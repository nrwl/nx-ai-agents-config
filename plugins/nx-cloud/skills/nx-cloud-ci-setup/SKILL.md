---
name: nx-cloud-ci-setup
description: Implement repository changes to set up Nx Cloud CI properly or make CI faster. Use when asked to split or atomize e2e or unit tests, share a dev server across e2e tasks, tune workers or launch templates, or finish an nx init or Turborepo migration. For finding problems from recorded CI data without changing the repo, use ci-optimization.
---

# Get a repository into good shape for Nx Cloud CI

Onboarding makes CI work. Its setup PR changes CI configuration only.
This skill takes a working setup and can change the repository so Nx
schedules and caches useful units of work. If CI has yet to go green,
identify what's blocking onboarding and get a working baseline before
judging performance.

Good CI runs the right checks, replays results when their inputs
haven't changed, and gives workers enough independent work to shorten
the critical path. A repo that already does these things may only need
one or two changes. Preserve task coverage and correct invalidation
even if broader inputs or fewer workers leave some performance on the
table.

## Find the work worth changing

Read the Nx and plugin versions, `nx.json`, the test and build tool
configs, and the CI file the branch actually uses. Follow the workflow
through to the Nx invocations and the worker setup it selects. For
representative projects, use `nx show project <project> --json` to see
resolved targets, inputs, outputs, and dependencies. Read the task
graph for the CI invocation when the order or placement of prerequisites
matters. Inferred targets and overrides can make the effective config
different from any one file.

If available, use [ci-optimization](../ci-optimization/SKILL.md) to
interpret recorded task and worker data and
[nx-cloud-api](../nx-cloud-api/SKILL.md) before calling the API. A recent
green run shows what CI actually ran, how much it reused, and where it
spent time. If history is thin, record what you can from a green run
and treat the configuration as evidence for hypotheses, with performance
still to be measured.

| What you see                                                              | Where to look                                                    |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| A long e2e task leaves the other workers idle                             | Test atomization and the CI target selection                     |
| Split tests spend much of their time starting the same server             | Continuous tasks, server reuse, and readiness                    |
| Most split tests rerun on small, unrelated edits                          | Declared inputs, inherited prerequisites, and file-level caching |
| Small PRs spin up a mostly idle fleet or large PRs queue for workers      | Worker sizing and lifecycle                                      |
| Typecheck is missing or build and test behave differently after migration | Inferred targets, tool configs, and migration parity             |

Pick changes that address the observed bottleneck and verify their effect.

### Usually do now

- Atomize a long suite so independent files can run and cache separately.
- Share one server per worker to avoid starting it for every spec.
- Fix `stop-after` so workers cover the full distributed workflow and stop when it finishes.
- Add dynamic worker sizes when small and large changes need different capacity.
- Fix an obviously broad input when you can verify what still invalidates the task.

### Usually follow up

- Debarrel imports when changing public exports or many consumers needs separate review.
- Scope directives across many test files once you can verify each test's dependencies.
- Reorganize TypeScript project references separately when build and editor behavior need migration checks.
- Measure sharding separately when file-level atomization still leaves a long task.

## Get more cache hits

### Split work at a useful boundary

A long suite with independent files is a good atomization candidate.
Files get separate cache entries and the scheduler can distribute
misses or retry a single failing file. Tiny suites or suites that
serialize on a shared resource can spend more on startup than they
gain from splitting.

For Cypress and Playwright, look for the inferred `e2e-ci` target
and its `e2e-ci--<file>` children (the prefix is configurable).
For supported Jest and Vitest versions, check the plugin's
`ciTargetName` option. Use `nx show project <project> --json` both to
find what's already present and to confirm what an edit actually
creates. Point CI at the aggregate target once it covers the intended
suite. Check for duplicate runs of the same suite, while preserving
any intentional second check or configuration.

### Share the app server

A split e2e suite can get slower if every file starts its own copy
of a server or fights for the same port. Use one Nx-managed serve
target as a continuous dependency when the runner and app support
reuse. Since Nx 21, `continuous: true` lets dependents run while the
server stays up. Ensure tests wait for readiness and reuse the endpoint.
A process belongs to its execution environment. Check where the tests
and server actually run and expect reuse within the worker serving
them. Check that fixtures and test data are safe to share.

### Protect correctness while narrowing inputs

Splitting scheduling and narrowing hashes solve different problems.
Each split task can still hash the whole app. Inspect the child's
`inputs` and `dependsOn`, plus any prerequisites inherited through
target defaults or overrides. If the task graph shows a costly
prerequisite copied onto every child, determine whether each test needs
it for execution, whether it contributes only to the hash, or whether
it is redundant. Keep required build, setup, and serve edges for a cold
run. Use documented atomizer controls for this installed version to
scope parent or server inputs where the test still tracks everything
it exercises.

Check `namedInputs`, including what `default`, `production`, and
shared globals actually expand to, and inspect how `targetDefaults`
and project overrides interact with inference. A workspace-wide glob
or shared input containing unrelated config can invalidate otherwise
independent work. Retain the source, dependencies, fixtures, relevant
environment values and runtime inputs that affect the result. Check
outputs too, since CI tasks that consume artifacts need those files
restored on a cache hit.

Barrel files can bring unrelated modules into the files a task reads
or give a project a dependency it otherwise wouldn't have. Inspect a
specific miss or import chain before attributing broad invalidation to
barrels. Suggest a scoped debarreling follow-up with the affected
targets when the fix would touch public exports or many consumers.

See [atomization and continuous tasks](references/atomization-and-continuous-tasks.md)
for example configurations for test atomization, server reuse, input scoping,
and dynamic worker sizing.

## Right-size the workers

Base worker count on observed parallel work after cache hits, and
machine size on the tasks' resource needs. Idle workers on small
changes and queued independent tasks on large ones are evidence for
dynamic sizing. A lone long task generally needs splitting, faster
execution, or better cache reuse before it benefits from more workers.

Check launch templates against what tasks use on the workers. Toolchain
versions, browser dependencies, install steps, and access to private
packages can differ from the main job. Give workers a lifecycle that
covers all intended distributed commands and releases compute when the
distributed work is done. Use the config and terms for this repo's
CI mode. See [workers](references/workers.md) for Nx Cloud CI and
external-provider equivalents.

## Finish the migration where it matters

After `nx init` or a move from Turborepo, compare CI behavior with
the old task definitions. Fix missing tasks, wrong build order, missing
inputs or outputs, and plugin conflicts before evaluating cache hits.
Use supported inference and configuration for the tool and Nx version.
If TypeScript inference is missing, find the reason in the project's
tsconfig layout, plugin configuration, or overlapping targets.
See [migration hygiene](references/migration-hygiene.md) for what to check.

## Verify the change on a real pipeline

Exercise the changed targets through the normal Nx commands first. For
cache changes, check a cold execution and a replay, and check that a
relevant edit invalidates the task while an unrelated edit can reuse it.
With the available CI permissions, run the real pipeline on the change
and inspect the exact commit. Use [monitor-ci](../monitor-ci/SKILL.md)
for live status when available, within the user's authorization for
any changes to the branch.

Look for the expected tasks and test coverage, intended cache replays
and output restoration, and correct worker startup, assignment, and
shutdown. For atomization, compare file coverage and server startup
logs across the worker runs. An empty affected run or a fully warm
run alone doesn't exercise the changed execution path.

Report the baseline and new pipeline links or commit SHAs, cache hits
over comparable cacheable tasks (with the counts), and wall-clock
duration over the same pipeline or job boundary. Compare similar
changesets and account for warm versus cold cache, task-count changes
from atomization, and retries. If the runs differ materially, describe
the difference and treat the numbers as observations. If CI access or
a baseline is missing, report local verification and the missing
measurement directly. Close with what changed and which follow-ups
are worth considering.
