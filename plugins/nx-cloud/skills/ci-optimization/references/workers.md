# Workers: utilization, compute, sizing and setup

How many workers a pipeline gets, how big they are, what they install and when
they stop decide both wall time and credits. The first half reads what the
workers did in recorded data; the second half changes the configuration.
[Distribute task execution](https://nx.dev/docs/features/ci-features/distribute-task-execution),
[Nx Cloud CI configuration](https://nx.dev/docs/reference/nx-cloud/ci-config)

Covers Nx Cloud Workers (Nx managed or bring your own compute). Manual
distribution on the customer's own machines has no worker records.

## Workspace totals

`cipe-stats` summarizes the CIPEs (pipelines) created in a window of up to 92
days: `vmMinutes`, `credits`, `cpuUtilization` and `memoryUtilization`, each
with an average, percentiles and its own `cipeCount`. Filter by `branch` and
`statuses`, and use `runner=WORKERS` to leave out manual distribution. The
utilizations are sampled use over the capacity of each worker's resource class
(0.5 is half), not the task-time view in the app's timeline; they need Nx 22.1
or later. It costs one more request per 5,000 CIPEs in the window.

Each CIPE has the same numbers on its `compute` field: `credits` (`total`,
`byResourceClass`, and `complete`), `vmMinutes` (`vmMinutesComplete`),
`workerCount` and the utilizations. They are filled in about 20 minutes after
the CIPE completes. `compute` is null for a CIPE that used no workers, such
as one whose tasks all came from the cache.

For the organization's bill, `npx nx-cloud org usage --daily` shows the month's
usage as the Usage page does (organization admins only). It is per
organization and month, and includes compute outside CIPEs, so it won't match
the sum of `cipe-stats` credits for the same days.

## Trend

Compare two windows of the same length, measured the same way: credits and VM
minutes per CIPE (average and p50/p95), and the CIPE count. Total credits can
rise only because more pipelines ran. Split the default branch from PRs, and
tie a step change to its date and a change in `.nx/workflows` or CI config.

## One pipeline's workers

The run groups with workers are the ones with a `workerCount` above zero
(`views/v0/pipeline-status/{cipeId}` lists a CIPE's run groups); follow their
`links.workers`. Each worker has its `launchTemplate`, `cpuCores`,
`onlineAt`/`offlineAt`, `avgCpu`/`maxCpu` (percent, 100 per full core) and
`avgMemory`/`maxMemory` (bytes, against `totalMemory`). With the tasks of the
pipeline, which carry `workerName`, `startedAt` and `completedAt`, work out per
worker:

- **startup:** from the run group's creation to `onlineAt`, and to its first
  task;
- **busy:** the union of its tasks' intervals, over its online time. Leave
  out `continuous` tasks (dev servers for e2e), which run for as long as their
  consumers;
- **idle tail:** from its last task to `offlineAt`.

Low busy time on many workers points at a fleet larger than the work, or a
long task that everything else waits for (see [atomization.md](atomization.md)). Low `avgCpu` with
high busy time suggests a smaller resource class or more parallelism per
worker; `maxMemory` near the limit suggests the opposite. Compare runs that did
the same amount of work (similar summed cache-miss time), not just the same
branch.

## Size the pool

Size the pool based on queued independent tasks, utilization, startup
time, and task duration from comparable pipelines. Fewer workers help
when small PRs are mostly cache hits. More workers help when large
changes have a ready queue that outlasts startup. Use a larger machine
when representative tasks hit memory or CPU limits. When one slow
task dominates, try improving that task first.

### Match the active CI configuration

| Active setup                                    | Sizing                                                                                                                                                                                                                                   | Worker lifecycle                                                                                                                                                 |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nx Cloud CI in `.nx/pipelines/ci.yaml`          | Select a worker template from the job's `workers` setting. A `worker-templates` entry can use `small`, `medium` and `large`. Nx Cloud sizes from remaining work after cache hits, starting the small pool and adding capacity as needed. | Set `stop-after` on the worker template entry when needed for the distributed targets.                                                                           |
| External CI using `nx-cloud start-workers`      | For `.nx/pipelines/ci.yaml`, use the selected `worker-templates` entry. If the run still reads `.nx/ci-config.yaml`, that format uses `dte.distribute-on`.                                                                               | Current pipeline format uses `stop-after`. The older CI config uses `lifecycle.stop-after`.                                                                      |
| External CI using `nx-cloud start-ci-run` flags | Pass `--distribute-on` a worker count and launch template, or a dynamic changeset file.                                                                                                                                                  | Use the CLI's supported stop flag. Older docs use `--stop-agents-after`, and current docs use `--stop-workers-after`. Check the version and `--help` used in CI. |

For dynamic pipeline pools, all three sizes are required. Keep at least
the same count for each launch template at every larger tier so the pool
can grow. With no stored task timings, as in a new workspace, every
distributed command picks `large`. Flag that when comparing the first
before-and-after runs, since worker counts can change as timings accumulate.
[Nx Cloud CI configuration](https://nx.dev/docs/reference/nx-cloud/ci-config)

For external CLI changesets, a file can look like this:

```yaml
# .nx/workflows/dynamic-changesets.yaml
distribute-on:
  small-changeset: 2 linux-medium-js
  medium-changeset: 4 linux-medium-js
  large-changeset: 8 linux-medium-js
```

```sh
npx nx-cloud start-ci-run --distribute-on=".nx/workflows/dynamic-changesets.yaml"
```

These counts show the shape. Choose counts from the repo's run data.
In external CI, run worker startup where the workflow expects it, often
early enough to overlap boot and dependency installation in the main
job. [Worker distribution](https://nx.dev/docs/features/ci-features/distribute-task-execution),
[Nx Cloud CLI](https://nx.dev/docs/reference/nx-cloud-cli),
[CI config migration](https://nx.dev/docs/kb/migrate-from-ci-config)

In `.nx/pipelines/ci.yaml`, select the worker template with `workers: pr`
on the job, set all three sizes, and include the targets that account for the
job's distributed commands in `stop-after`:

```yaml
worker-templates:
  pr:
    small: 2 linux-medium-js
    medium: 4 linux-medium-js
    large: 8 linux-medium-js
    stop-after: [test-ci, e2e-ci]
```

## Stop after the actual distributed work

Stopping workers promptly reduces idle compute when reporting or other
main-job work continues afterward. Derive the condition from distributed
commands and target configurations in the workflow. For example, stopping
on `build` can cut off a later `e2e-ci` command, even when both were green
before the change. Include the targets needed to account for every
distributed invocation, including conditional paths, and check a run
that exercises those paths. If no stable target list represents the
workflow, check the installed mode's lifecycle or cleanup options before
adding a target-based stop rule.

## Match the worker environment to the tasks

In pipeline YAML, define custom images and initialization under
`launch-templates` and reference the template from the job or worker
pool that needs it. In older Nx Agents setups, look for a launch workflow
under `.nx/workflows/` and reference its template from the active
distribution config.

Prefer a prebuilt template when it already covers the runtime and
resources. Customize for observed needs such as a browser image, a
specific Node or package-manager version, a JDK, private dependency
access, or a service needed by tests. Confirm checkout, lockfile-based
install, and setup on the workers themselves. Preserve the existing
secret mechanism and pass only what the worker needs. Keep launch
templates and assignment rules aligned across changeset tiers so a
restricted task always has an eligible worker.

Check worker setup logs for time spent on unnecessary installations.
After any template, count, or lifecycle change, verify real task
assignment, queue time, peak resource use where available, and shutdown.
Choose a configuration that shortens elapsed time at a reasonable
compute cost for the common changeset. [Launch templates](https://nx.dev/docs/kb/launch-templates),
[Nx Cloud CI images](https://nx.dev/docs/kb/nx-cloud-ci-images)
