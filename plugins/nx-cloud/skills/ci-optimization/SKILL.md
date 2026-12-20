---
name: ci-optimization
description: Optimize Nx Cloud CI after onboarding or migration and in existing workspaces. Atomize only costly e2e or similar integration suites, keep unit tests grouped, scope per-file caching with @nx-depends-on, vary worker counts within a VM budget, and preserve concurrency constraints during distribution. Use for slow or expensive CI, flaky tasks, splitting or sharding tests, shared dev servers, scheduling constraints, low cache hit rates, broad inputs, worker utilization, stop-after, launch templates, compute and credit trends, recurring checks, and finishing nx init or Turborepo migrations. Use the nx-cloud-api skill for recorded data.
---

# CI optimization

## Moving CI to Nx Cloud CI

When the user wants to move CI from GitHub Actions or another provider,
start with [Moving CI to Nx Cloud CI](references/move-to-nx-cloud-ci.md).
The goal is for Nx Cloud to run the checks. An external provider can
already use Nx Cloud for caching and distribution.

## Start with four checks in every repository

For onboarding and general CI optimization, work through all four checks
even when there's no CI history yet. For a focused question, follow just
the relevant guidance. If the user asks for an assessment, report the gaps.
When asked to optimize the repo, implement the missing pieces and verify them.

Read the active workflow through to the Nx commands, worker setup and
selected configurations. Check the installed Nx and plugin versions and
the resolved targets. Preserve the tests, coverage, reports, triggers and
base branch. Check existing concurrency limits before changing how tests
are split or distributed. Keep working configuration and change only
what's needed.

1. **Atomize only heavy e2e or similar integration tests.** Keep ordinary
   unit tests grouped. Split a suite only when it has a manageable number
   of independent files and each file costs enough to justify a separate
   task. A long suite of many quick tests doesn't qualify. Use per-file
   timings when available. Without history, look for clear evidence of
   expensive work in each spec. When unsure, leave the suite grouped.
   Preserve existing splits. For eligible suites, switch CI to the split
   aggregate (often `e2e-ci`) and verify every suite still runs once.

   **Share servers through continuous task dependencies.** For new and
   existing atomized e2e suites, make every per-file target depend on
   the same continuous Nx target for each local server it needs. Wait
   for readiness and reuse the running server across specs on a worker.
   Check the child dependencies and verify one startup per server on
   that worker. See [atomization.md](references/atomization.md).

2. **Cache eligible split tasks independently.** Check that each child is
   cacheable. When atomizing E2E, audit every spec. Trace the routes and
   flows it exercises to the feature and service libraries that implement
   them. On a supported runner, list those projects in a `// @nx-depends-on:`
   comment for each scoped spec and exclude the app project from its
   cache key. Keep the shared server as a continuous dependency with
   `waitFor: "ready"` and `inputs: false`.
   Verify that edits to exercised libraries rerun the spec. Unrelated
   library and app-only edits reuse its cached result when the other inputs
   are unchanged. Keep broad inputs for whole-app tests or uncertain
   dependencies and name the exceptions.
   See [cache-misses.md](references/cache-misses.md#narrow-a-split-tasks-hash).

3. **Vary worker counts with the workload.** Set up distribution for
   eligible CI jobs and configure small, medium and large pools.
   Use recent comparable CI executions to estimate the work remaining
   after cache hits, even if no suite qualifies for splitting. If the
   budget is unclear, ask how many VMs may run at once per pipeline,
   including main jobs. Without history, start within that limit and
   refine from the first runs.
   See [workers.md](references/workers.md#size-the-pool).

4. **Preserve concurrency constraints.** Find tasks that currently run
   one at a time and determine why. Inspect CI commands, workspace
   defaults, assignment rules and test runner settings. When tasks
   cannot safely overlap on one worker, use `scheduling-constraints`
   with `cannot-run-with` for the conflicting tasks, including atomized
   children. Keep compatible tasks free to run alongside them. Preserve
   existing dependencies. Never add `dependsOn` just to prevent overlap.
   Verify the selectors against resolved task names. If the reason for
   a limit is unclear, preserve it and ask before relaxing it.
   See [workers.md](references/workers.md#preserve-concurrency-constraints).

If a history lookup fails, report that the data is unavailable and
continue with local checks and provisional sizing. Keep the configured
workspace ID. An unavailable history is different from a verified empty
history.

For each check, report what was already working, what changed, how you
verified it and any gaps. Explain which suites you split or kept grouped
and why. Include evidence of server reuse where applicable, the number of
children with scoped inputs, worker counts and VM ceiling. For each
concurrency limit, report the reason and how it is preserved.

### Check defaults before adding configuration

A missing environment variable says nothing about the workspace setting.
New Nx Cloud workspaces enable dynamic task packing and Ultracache by
default. Older workspaces can differ. Check the workspace settings and
what recent executions actually used. If evidence is missing, say so.
Omit overrides that repeat defaults or force a workspace setting on.
In particular, avoid adding `NX_CLOUD_AUTO_TASK_PACKING`,
`NX_CLOUD_CONTINUOUS_ASSIGNMENT`, `NX_CLOUD_USE_ULTRACACHE` or
`NX_CLOUD_ULTRACACHE_MODE` as setup steps.

- **Packing** decides which tasks fit together on each worker using CPU
  and memory profiles. A new workspace may still be collecting profiles.
  Dynamic pool sizes control how many machines Nx Cloud can start.
  [Dynamic task packing](https://nx.dev/docs/features/ci-features/distribute-task-execution)
- **Ultracache** learns file inputs on Nx Cloud Workers with Nx 24+.
  Later CI runs can use those recordings even outside Workers. Local
  runs and tasks without recordings still use declared file inputs.
  Retain required environment and runtime inputs and declare outputs
  consumers need on a cache hit.
  [Remote caching](https://nx.dev/docs/features/ci-features/remote-cache)

## Other sources of slow or unreliable CI

- **Too many projects run.** Check the selection in `nx affected` and any
  unfiltered `run-many`. Nx Cloud CI sets the affected base. On external CI
  check the last successful main-branch commit (`nrwl/nx-set-shas` or
  `NX_BASE` and `NX_HEAD`). Look for excessive project dependencies such as
  a shared barrel library. [Affected](https://nx.dev/docs/features/ci-features/affected)
- **Frequent misses.** Rank cacheable tasks by total miss time and trace
  repeated misses or broad and volatile inputs. [Cache misses](references/cache-misses.md)
- **Flaky tasks.** Rank by time lost to retries. Inspect failed attempts
  before attributing a cause. [Flaky tasks](references/flaky-tasks.md)
- **Migration gaps.** After `nx init` or a Turborepo migration, check
  inference, dependency order, inputs and outputs against the original
  tasks. [Migration hygiene](references/migration-hygiene.md)

## See where a workspace stands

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
[nx-cloud-api](../nx-cloud-api/SKILL.md) for API discovery, authentication,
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

### Things that skew every finding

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

## Verify the change

Start with resolved targets and focused input checks before running whole
suites. For scoped E2E, follow the
[per-spec input and cache checks](references/cache-misses.md#verify-a-split-task).
For other split suites, confirm a miss and then a hit on a representative
child with caching enabled.

If Nx requires Cloud to run an aggregate locally, inspect its graph and
execute the exact child names from it with `nx run-many -t <child1> <child2>`.
Confirm that the expected number of tests actually ran.

Reserve `--skip-nx-cache` for a one-off local run that must execute fresh.
It bypasses reads and writes and fails on Nx Cloud CI jobs with Workers.
Keep caching and distribution enabled for pipeline comparisons.

Compare representative baseline and changed pipelines with the same
measurement boundaries. [monitor-ci](../monitor-ci/SKILL.md) watches a
real run. Check file coverage, server reuse, per-child hits and misses,
worker counts and shutdown. Report wall time, VM minutes and cache hits
with counts. Account for warm caches, changed task counts and retries.
A fully cached or empty affected run gives little evidence about scheduling.
If CI hasn't run yet, label the sizing provisional and list the checks
that still need a run.

## Following up

`nx-cloud-cache-investigator` explains one cache miss in depth, and
`nx-cloud-ci-failure-review` one failed pipeline. Link the recorded data that
supports each finding.
