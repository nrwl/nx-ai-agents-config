# Size and configure Nx Cloud workers

Size the pool based on queued independent tasks, utilization, startup
time, and task duration from comparable pipelines. Fewer workers help
when small PRs are mostly cache hits. More workers help when large
changes have a ready queue that outlasts startup. Use a larger machine
when representative tasks hit memory or CPU limits. When one slow
task dominates, try improving that task first.

## Match the active CI configuration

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
