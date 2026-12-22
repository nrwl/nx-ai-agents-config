# Worker utilization, compute, sizing and setup

How many workers a pipeline gets, how big they are, what they install and when
they stop decide both wall time and credits.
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

Compare credits and VM minutes per CIPE (average and p50/p95) and CIPE count
across two windows of the same length. Check whether a rise in total credits
comes from higher volume or cost per run. Split the default branch from PRs and
tie a step change to its date and a change in `.nx/workflows` or CI config.

## Preserve concurrency constraints

Before changing distribution or splitting a suite, find where CI limits
concurrency. Check `--parallel=1`, workspace defaults, assignment rules
with `parallelism: 1`, existing scheduling constraints and runner settings
such as Playwright's `workers: 1`, Jest's `--runInBand` and Vitest's
`fileParallelism: false`. Trace each setting to the affected projects
and targets. A runner limit applies within each invocation. Two atomized
tasks can launch separate invocations on the same worker.

Find the resource that makes overlap unsafe. Look at setup and teardown,
shared mutable test data, ports, output paths and previous failures.
Several specs can safely read from the same continuous server. If they
reset the same database between tests, they may need to run one at a
time. Add a constraint only for a confirmed conflict. Keep unexplained
limits in place and ask about their purpose before changing them.

Preserve existing dependencies. Never add `dependsOn` just to prevent
overlap. Use `scheduling-constraints` with `cannot-run-with` for conflicting
tasks, including atomized children.

In `.nx/pipelines/ci.yaml`, find the worker template selected by the
job's `workers` field. Merge the rule into that template and preserve
its sizes, existing rules and shutdown conditions. For example, suppose
the shop feature specs reset the same database on each worker.

```yaml
worker-templates:
  checks:
    scheduling-constraints:
      - projects: ['@org/shop-e2e']
        targets: ['e2e-ci--src/features/*']
        cannot-run-with:
          - projects: ['${self.project}']
            targets: ['e2e-ci--src/features/*']
```

Both sides match the feature spec targets because those tasks conflict
with each other. `${self.project}` restricts the other task to the same
project. If different projects share the resource, include every
conflicting group in the selectors. Keep unrelated work eligible to
run, including lint and ordinary unit tests. Avoid broad patterns that
also match the continuous server or readiness tasks needed by the specs.

Use the workflow's actual configuration format. Validate the YAML
against its schema. Inspect the CI task graph and list which projects,
targets and configurations each rule selects. Check a conflicting pair
and a compatible pair. Preserve runner settings that still protect work
inside a single invocation. For a recorded run, compare time intervals
on each worker. Without a run, report that only the configuration and
selectors were checked.
[Nx Cloud scheduling constraints](https://nx.dev/docs/features/ci-features/distribute-task-execution)

## Size the pool

### Moving an existing pool

A migration starts with the same number of machines running tasks.
Nx Cloud CI's main job runs a worker by default. When it can do the same
work as an external agent, N agents translate to N − 1 extra workers
in each tier. Review generated counts too. A disabled main-job worker or
one that can't run those tasks doesn't replace an agent.

A change in capacity needs evidence from comparable runs, such as repeated
idle time or independent tasks waiting for slots. Without that evidence,
keep the existing capacity.

### Establish the VM budget

Look for an agreed limit in the request or CI configuration. If unclear,
ask “How many VMs can a pipeline use at peak, including the main job?”
Give the current peak when known. Confirm whether a stated limit counts extra
workers or all VMs. For unattended reviews, give an estimate within the
existing allocation and flag any unknown budget.

Account for all jobs that can overlap, including matrix legs, main jobs
and other pools. Split the available capacity across simultaneous jobs.
A main-job worker shares its job's machine. Count that VM once. On Nx
Cloud CI this worker is on by default. External `start-workers` doesn't
create a main-job worker from the pipeline YAML.

### Estimate small, medium and large

Use representative completed pipelines when available. Sample small
PRs, typical changes and broad changes separately. Preserve a link to
each baseline. Compare similar workloads after cache hits and keep
different resource classes separate.

- Inspect `compute.resourcePackingEnabled` where available. A true value
  can cover a mix of run groups. Missing means unknown. Packing controls
  concurrency within a worker. Let it handle CPU and memory placement.
- Follow `links.workers` on the run group and `links.workerTime` where
  available. Compare boot and setup time, busy share, idle time between
  tasks and after the last task, CPU and peak memory. If worker time is
  unavailable, estimate busy time from the union of executed task
  intervals per worker, excluding long-lived servers.
- Start from observed peak concurrent workers on comparable runs.
  For each tier, compare the peak with how many workers were busy at
  the same time through most of the run. Reduce a tier when workers
  repeatedly sit idle. Increase it when independent tasks wait for slots
  longer than another worker takes to start. Check task dependencies and
  assignment rules first. More workers won't shorten a serial chain.
  After atomizing, recheck how many children are ready together and how
  many miss the cache.
- Choose the smallest pool that clears each workload's queue within the
  time goal and VM budget. Explain the counts using observations such as
  “Half the workers stayed idle on small PRs.” Check VM minutes and
  wall time after the change.

For a new pool without useful history, count independent tasks in the
proposed CI graph. Count a grouped unit suite as one task. Use that
count, required machine types and the budget to propose provisional tiers.
Start small with the minimum useful capacity, grow
for a typical change and cap large at the useful parallel work that
fits the budget.
If the limit leaves no room to vary counts, explain that constraint.
Revisit after several representative runs.

### Match the active CI configuration

If an eligible job has no pool, add one even when no suite qualifies for splitting.
On Nx Cloud CI, select a worker template on the job. For external CI,
start Workers before the distributed commands. Check that the job runs
cacheable Nx tasks, the workers can install and execute them, and the
workflow can release them. Keep deployment and other intentionally
undistributed steps outside the pool.

| Active setup                                    | Sizing                                                                                                                                                                                                                                   | Worker lifecycle                                                                                                                                                 |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nx Cloud CI in `.nx/pipelines/ci.yaml`          | Select a worker template from the job's `workers` setting. A `worker-templates` entry can use `small`, `medium` and `large`. Nx Cloud sizes from remaining work after cache hits, starting the small pool and adding capacity as needed. | Set `stop-after` on the worker template entry when needed for the distributed targets.                                                                           |
| External CI using `nx-cloud start-workers`      | For `.nx/pipelines/ci.yaml`, use the selected `worker-templates` entry. If the run still reads `.nx/ci-config.yaml`, that format uses `dte.distribute-on`.                                                                               | Current pipeline format uses `stop-after`. The older CI config uses `lifecycle.stop-after`.                                                                      |
| External CI using `nx-cloud start-ci-run` flags | Pass `--distribute-on` the path to a dynamic changeset file.                                                                                                                                                                             | Use the CLI's supported stop flag. Older docs use `--stop-agents-after`, and current docs use `--stop-workers-after`. Check the version and `--help` used in CI. |

Set all three tiers explicitly for a dynamic pool. In pipeline YAML
replace a fixed count with the tiers, keeping the job wired to the
selected template. Counts are totals per launch template. They can only
stay level or increase at each step. The small pool starts immediately.
At each distributed command, Nx Cloud sizes up based on remaining work
after cache hits. It adds only the difference and retains earlier workers.
With no stored timings it selects large, so even the first run must fit
the budget. [Nx Cloud CI configuration](https://nx.dev/docs/reference/nx-cloud/ci-config)

For external CI with `start-ci-run`, adapt this example to the available
capacity. Pass the file path on the existing command.

```yaml
# .nx/workflows/dynamic-changesets.yaml
distribute-on:
  small-changeset: 3 linux-medium-js
  medium-changeset: 4 linux-medium-js
  large-changeset: 5 linux-medium-js
```

```sh
npx nx-cloud start-ci-run --distribute-on=".nx/workflows/dynamic-changesets.yaml"
```

On Nx Cloud CI, the same 3/4/5 task machines are the main job plus
2/3/4 extra workers. This entry in `.nx/pipelines/ci.yaml` assumes the job
uses `workers: pr` and the same machine type. Keep custom launch templates
and existing constraints.

```yaml
worker-templates:
  pr:
    small: 2 linux-medium-js
    medium: 3 linux-medium-js
    large: 4 linux-medium-js
    stop-after: [test, e2e-ci]
```

[Worker distribution](https://nx.dev/docs/features/ci-features/distribute-task-execution),
[Nx Cloud CI commands](https://nx.dev/docs/reference/nx-cloud/ci-commands),
[CI config migration](https://nx.dev/docs/kb/migrate-from-ci-config)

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
