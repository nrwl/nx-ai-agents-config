---
name: ci-optimization
description: Make a workspace's Nx Cloud CI faster, cheaper and more reliable, from recorded CI data and the repo's configuration. Use when a user asks why CI is slow or expensive, for the flakiest or most costly flaky tasks, tasks to atomize or shard, targets with a low cache hit rate or inputs that are too broad, idle or oversized workers, or how CI compute and credits are trending, including as a recurring or scheduled check. Also use to get a repository into good shape after Nx Cloud onboarding, such as atomizing e2e or unit tests, sharing a dev server across split tests, sizing workers, stop-after and launch templates, or finishing an nx init or Turborepo migration. Requires the nx-cloud-api skill for recorded data.
---

# CI optimization

What makes Nx Cloud CI fast, how to see where a workspace stands, and what to
change. The levers below are roughly in order of impact: the first ones decide
how much work CI does at all, the later ones how quickly and cheaply it gets
through what's left. A workspace that already uses a lever well needs nothing
there. Each reference covers one area: how to find problems in recorded data,
and how to change the configuration.

## What makes Nx Cloud CI fast

### Run only what a change affects

`nx affected` runs the tasks of the projects a change touches and the
projects that depend on them. Everything else never starts. It needs a
correct base: in CI that is the last successful commit on the main branch
(`nrwl/nx-set-shas` on GitHub Actions, or `NX_BASE` and `NX_HEAD`). A CI that
runs `run-many`, or `affected` against a base that's always far behind, does
the whole workspace on every PR. A graph with too many edges, such as every
project depending on one shared barrel library, has the same effect.
[Affected](https://nx.dev/docs/features/ci-features/affected)

### Get cache hits

Nx Cloud's remote cache replays a task whose inputs haven't changed, on any
machine, in seconds. Hit rate is decided by the inputs: a target that hashes
the `default` named input (`{projectRoot}/**/*`) reruns on test, docs and
config edits it doesn't read; `^default` instead of `^production` does the
same for dependencies; a workspace-wide glob, a volatile environment
variable or a generated file make every run a miss. Undeclared outputs
make a hit useless to the tasks that need the files.
[How caching works](https://nx.dev/docs/concepts/how-caching-works),
[Inputs](https://nx.dev/docs/reference/inputs),
[Remote cache](https://nx.dev/docs/features/ci-features/remote-cache).
Details: [cache-misses.md](references/cache-misses.md).

### Distribute tasks across workers

Nx Cloud spreads the task graph over a pool of workers, placing tasks by
their recorded durations and dependencies. With enough workers, a
pipeline's wall time approaches its critical path: the longest chain of
tasks that have to run one after another. Distribution only helps when
there's independent work to spread.
[Distribute task execution](https://nx.dev/docs/features/ci-features/distribute-task-execution)

### Split long tasks

One 20-minute e2e or test task is the critical path however many workers
there are, and a single flaky spec reruns all of it. The Atomizer splits
a target into one task per file (`e2e-ci--<file>` under an `e2e-ci`
aggregate) for Cypress, Playwright, Jest and Vitest, configured with the
plugin's `ciTargetName`. Each file then distributes, caches and retries on
its own. Sharding with the runner's own `--shard` is the fallback where
the Atomizer can't split, or where per-file startup would dominate.
[Atomizer](https://nx.dev/docs/features/ci-features/split-e2e-tasks).
Details: [atomization.md](references/atomization.md).

### Share one server across split tests

Split e2e tests get slower than the unsplit suite when every file starts
its own copy of the app. A `continuous` serve target, declared as a
dependency of the split tasks, starts once per worker and stays up while
they run. A common trap: older Nx-generated Playwright configs set
`webServer.reuseExistingServer: !process.env.CI`, which is false in CI, so
Nx doesn't infer the server task and each file starts its own server.
[Playwright web server readiness](https://nx.dev/docs/kb/playwright-web-server-readiness),
[Project configuration](https://nx.dev/docs/reference/project-configuration).
Details: [atomization.md](references/atomization.md).

### Narrow the hash of split tasks

Splitting changes scheduling, not hashing: by default each split file
still hashes the whole app and its server, so any change reruns all of
them. `// @nx-depends-on: <projects>` in a test file (Nx 24+) scopes its
hash to the projects it exercises, and `inputs: false` on a continuous
dependency keeps the server running without hashing its inputs. Both
trade invalidation for hits, so they need care.
[Skip unaffected split e2e tests](https://nx.dev/docs/kb/skip-unaffected-e2e-tests),
[Inputs of continuous dependencies](https://nx.dev/docs/reference/inputs#inputs-of-continuous-dependencies).
Details: [cache-misses.md](references/cache-misses.md#narrow-a-split-tasks-hash).

### Size workers to the work

A fixed fleet is too big for a small PR that's mostly cache hits and too
small for a change that touches everything. Worker templates with
`small`, `medium` and `large` pools let Nx Cloud size by the work left
after cache hits. `stop-after` releases workers once the distributed
commands are done; set too narrowly, it cuts off a later command. Launch
templates decide what each worker installs before its first task, which
is paid on every worker in every pipeline.
[Nx Cloud CI configuration](https://nx.dev/docs/reference/nx-cloud/ci-config),
[Launch templates](https://nx.dev/docs/kb/launch-templates).
Details: [workers.md](references/workers.md).

### Fix the costliest flaky tasks

Nx Cloud detects tasks that fail and pass on the same inputs and retries
them, so each flake costs the task's duration again, and blocks the
pipeline when the retry also fails. Rank them by time lost, not by rate.
[Flaky tasks](https://nx.dev/docs/features/ci-features/flaky-tasks).
Details: [flaky-tasks.md](references/flaky-tasks.md).

### Keep the task graph honest after a migration

After `nx init` or a move from Turborepo, the levers above only work on a
graph that describes the real tasks. Missing TypeScript inference, a
workaround target, a lost dependency order or a missing output makes CI
skip work or cache the wrong thing. Fix it with the supported plugins and
configuration rather than a workaround.
[Migrating from Turborepo](https://nx.dev/docs/kb/from-turborepo),
[Nx with TypeScript](https://nx.dev/docs/technologies/typescript/introduction).
Details: [migration-hygiene.md](references/migration-hygiene.md).

## See where a workspace stands

Two sources, and say which statements come from which:

- **Recorded data** shows what CI actually ran, what it reused and where it
  spent time: pipelines, tasks, cache hits, flakes, worker utilization and
  credits.
- **The checkout** shows why: `nx show project <name> --json` gives resolved
  targets, inputs, outputs and dependencies, including inferred ones such as
  `e2e-ci--*` that aren't in any file. It needs installed dependencies and
  computes the project graph, which in a Gradle or Maven workspace starts the
  build tool. Without it, read `nx.json` (`targetDefaults`, `namedInputs`,
  `plugins`), `project.json` and `package.json`. Also read the CI file the
  branch uses, through to its Nx invocations and worker setup.

Use the Nx Cloud CLI where it has a command, and `npx nx-cloud api` (the
`nx-cloud-api` skill: authentication, pagination, errors, counting rules) for
the rest. The CLI commands need `NX_CLOUD_EXPERIMENTAL_CLI=true`; read their
`--help` for flags and JSON shapes.

| Data                                       | Source                                                                    |
| ------------------------------------------ | ------------------------------------------------------------------------- |
| Pipelines in a window                      | `npx nx-cloud pipeline list --since 7d --branch <b> --status FAILED`      |
| One pipeline's tasks, retries, cache state | `npx nx-cloud pipeline task list <pipeline> --retried --attempts` (1)     |
| Failed task logs, earlier attempts         | `npx nx-cloud pipeline logs`, `npx nx-cloud pipeline task logs --attempt` |
| Organization usage (credits or dollars)    | `npx nx-cloud org usage --daily` (organization admins only)               |
| Daily flakiness per task                   | API `flaky-tasks`, then `flaky-tasks/{metricId}/executions`               |
| Daily runs, hit rate, p50/p95 per target   | API `task-stats`                                                          |
| Runs with retried tasks across pipelines   | API `runs` with `hasRetriedTasks=true`                                    |
| CI compute, utilization and credits        | API `cipe-stats`, each CIPE's `compute`, run-group `workers`              |

(1) It makes one request per run of the pipeline, reads at most 500 tasks per
run (`truncated: true` when a run has more), and has no `hash` or `cacheable`.
For large pipelines, or those fields, read the runs' tasks with the API:
`batch/v0/run-tasks` for up to 25 runs in one request.

Names differ between sources: the task ID is `taskId` in the CLI and `id` in
the API, and the project filter is `project` on `flaky-tasks` but
`projectName` on `task-stats`. Check each with `--describe` or `--help`.

The API has no record of a task's resolved inputs, its configuration or the
reason for a miss; those come from the checkout. A new workspace with little
history has thin data: record what a green run shows, and treat the
configuration as evidence for hypotheses still to be measured.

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
- **Leave out tasks whose duration isn't work.** Non-cacheable tasks,
  `continuous` tasks, and servers that other tasks wait for (a local registry
  or dev server with a ready signal) run as long as their consumers and
  always miss.

## Changing the repository

A finding is a hypothesis until a change is measured in CI. When the user
wants changes, not only findings, pick the ones that address the observed
bottleneck, and keep task coverage and correct invalidation even where that
leaves some performance on the table.

Some changes fit one PR: atomizing a long suite, sharing its server,
`stop-after` and worker sizes, or an obviously broad input whose remaining
invalidation can be checked. Others deserve their own review and are better
proposed as follow-ups: debarreling public exports, `@nx-depends-on` across
many test files, reorganizing TypeScript project references, sharding.

Verify through the normal Nx commands first: for cache changes, a cold run,
a replay, a miss on a relevant edit and a hit on an unrelated one. Then run
the real pipeline on the change; [monitor-ci](../monitor-ci/SKILL.md) watches
it. Check that the expected tasks ran, split tests covered the same files,
servers started once per worker, and workers stopped after the distributed
work. Report the baseline and new pipelines, cache hits over comparable
cacheable tasks (with the counts), and wall time over the same pipeline
boundary, noting warm or cold cache, task-count changes from atomization and
retries. An empty affected run or a fully warm one doesn't exercise the change.

## Following up

`nx-cloud-cache-investigator` explains one cache miss in depth, and
`nx-cloud-ci-failure-review` one failed pipeline. Link the recorded data that
supports each finding.
