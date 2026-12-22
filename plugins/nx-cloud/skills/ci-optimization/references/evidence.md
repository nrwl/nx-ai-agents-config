# See where a workspace stands

Distinguish observations from configuration and hypotheses.

- **Recorded data** shows what CI actually ran, what it reused, how it
  used workers and where it spent time and credits.
- **The checkout** explains the setup. `nx show project <name> --json` gives resolved
  targets, inputs, outputs and dependencies, including inferred ones such as
  `e2e-ci--*` that aren't in any file. It needs installed dependencies and
  computes the project graph, which in a Gradle or Maven workspace starts the
  build tool. Without it, read `nx.json` (`targetDefaults`, `namedInputs`,
  `plugins`), `project.json` and `package.json`. Flag any unverified inference.

Use the Nx Cloud CLI where it has a command. Read
[nx-cloud-api](../../nx-cloud-api/SKILL.md) for API discovery, authentication,
pagination and counting rules. In a pnpm workspace use `pnpm exec nx-cloud`.
Check `--help` and request `--json`. On older clients that report
`Unknown Command` for `pipeline` or `org`, try prefixing just that command
with `NX_CLOUD_EXPERIMENTAL_CLI=true`. Keep this out of repo configuration.

| Data                                     | Source                                                                    |
| ---------------------------------------- | ------------------------------------------------------------------------- |
| Pipelines in a window                    | `npx nx-cloud pipeline list --since 7d --branch <b>`                      |
| One pipeline's tasks and cache state     | `npx nx-cloud pipeline task list <pipeline> --attempts` (1)               |
| Failed task logs, earlier attempts       | `npx nx-cloud pipeline logs`, `npx nx-cloud pipeline task logs --attempt` |
| Organization usage (credits or dollars)  | `npx nx-cloud org usage --daily` (organization admins only)               |
| Daily flakiness per task                 | API `flaky-tasks`, then `flaky-tasks/{metricId}/executions`               |
| Daily runs, hit rate, p50/p95 per target | API `task-stats`                                                          |
| Runs with retried tasks across pipelines | API `runs` with `hasRetriedTasks=true`                                    |
| CI compute, utilization and credits      | API `cipe-stats`, each CIPE's `compute`, run-group `workers`              |

Check `truncated` on both lists. Narrow the window or raise `--limit` for
pipelines. The reported branch is often the PR number. `--branch` accepts
that or the git branch name.

(1) Add `--retried` only for retry analysis. The CLI reads at most 500 tasks
per run and 500 runs per group. For larger pipelines or the `hash` and
`cacheable` fields use the API's `batch/v0/run-tasks` for up to 25 runs
per request and follow each run's pagination.

Names differ between sources: the task ID is `taskId` in the CLI and `id` in
the API, and the project filter is `project` on `flaky-tasks` but
`projectName` on `task-stats`. Check each with `--describe` or `--help`.

For distributed runs, use recorded task dependencies and timing to trace
the critical path. Check learned Ultracache inputs where available. Use
the matching checkout to explain how Nx resolved the target and verify
suspected causes of a miss.

## Things that skew every finding

- **Aggregate rows before ranking.** `task-stats` and `flaky-tasks` have one
  row per task per UTC day. Sum the days, weighting rates by their counts.
- **Group sharded and atomized siblings.** `test-ci-group-1..12` or
  `e2e-ci--<file>` targets are one target; group them by name pattern, or one
  problem fills the whole list. `targetGroupName` is the target's group label
  in the project (such as `E2E (CI)` or a Gradle task group), not a sign that
  a target was split.
- **Rank by time, not by rate.** A 2% flake on a 20-minute task that runs 500
  times a week costs more than a 40% flake on a lint that runs twice.
- **Big windows are many pages.** A large, atomized workspace has thousands
  of `task-stats` rows a day, so a week can be tens of pages. One way: read one
  full recent day, rank projects by miss time, then read the week for the top
  projects with `projectName`. Say what the data leaves out.
- **Today is not over.** Daily rows for the current UTC day still change.
- **Compare like with like.** Measure two windows the same way. `task-stats`
  and `flaky-tasks` have no branch filter, and mix the default branch, PRs and
  scheduled jobs (a nightly matrix can dominate some targets). To separate
  them, sample pipelines with `pipeline list --branch` or `cipe-stats` with
  `branch`.
- **Use the right denominator.** Omit non-cacheable and continuous tasks
  from cache metrics. Include finite uncached work when tracing wall time.
  Measure a server's startup delay separately from its lifetime.
