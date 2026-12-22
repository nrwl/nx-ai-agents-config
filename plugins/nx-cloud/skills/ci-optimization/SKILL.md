---
name: ci-optimization
description: Set up or move CI to Nx Cloud CI, improve an open Nx Cloud setup PR on its branch, or optimize existing CI on Nx Cloud CI or another provider using Nx Cloud. Atomize only costly e2e or similar integration suites, keep unit tests grouped, scope per-file caching with @nx-depends-on, vary worker counts within a VM budget, and preserve concurrency constraints during distribution. Use for slow or expensive CI, flaky tasks, splitting or sharding tests, shared dev servers, scheduling constraints, low cache hit rates, broad inputs, worker utilization, stop-after, launch templates, compute and credit trends, recurring CI reviews, and finishing nx init or Turborepo migrations. Use the nx-cloud-api skill for recorded data.
---

# CI optimization

If you opened this file on raw.githubusercontent.com, resolve each relative
link against the URL of the file containing it, including links inside references.

## Where is the repository now?

**Nx Cloud CI isn't set up yet.** A starter workflow can miss checks
hidden in scripts or leave the same tests running on two providers.
[Moving CI to Nx Cloud CI](references/move-to-nx-cloud-ci.md) includes
finishing any starter workflows, preserving checks and triggers, and
tuning the pipeline in the same PR.

**Nx Cloud's setup PR is open.** A second setup would leave two competing
versions of the workflow. The existing branch is where [pipeline failures](../monitor-ci/SKILL.md)
get fixed first. [Comparing the setup with the original CI](references/move-to-nx-cloud-ci.md#review-a-setup-pr)
reveals missing or duplicate checks before tuning that PR.

**CI already runs on Nx Cloud CI or another provider with Nx Cloud.**
Caching and distribution can speed up the active workflow in place.
Using Nx Cloud on another provider doesn't require moving CI.

## What makes CI fast?

For setup and general optimization, all of these topics usually matter,
even without CI history. For a specific problem, the relevant topic
may be enough.

**Expensive integration suites.** An e2e suite that runs as one task
sets a floor on pipeline time. [Splitting costly independent specs](references/atomization.md)
lets them run in parallel and share servers. Splitting cheap unit tests
adds startup costs.

**Independent caching for split tasks.** Broad inputs can make a change to
one feature rerun every spec. [Narrower cache keys](references/cache-misses.md#narrow-a-split-tasks-hash)
help when each spec's dependencies are clear. For recurring misses,
the most expensive tasks offer the biggest potential savings.

**Worker counts.** Idle workers spend credits, while too few workers
leave independent tasks waiting. [Pool sizing](references/workers.md#size-the-pool)
depends on the work left after cache hits and the available VM budget.

**Concurrency limits.** Tests that reset the same database can fail when
they overlap. [Scheduling constraints](references/workers.md#preserve-concurrency-constraints)
keep conflicting tasks apart while unrelated work runs in parallel.

## Where else can CI lose time?

**Too many projects run.** If a small change triggers most of the workspace,
[project selection](references/change-and-verify.md#when-too-many-projects-run)
may depend on the wrong base commit or an overly broad dependency.

**Retries hide failures.** A green run can include several costly attempts.
[Flaky tasks](references/flaky-tasks.md) fail and pass on the same inputs.
Time lost to retries shows which failures are worth investigating first.

**CI changed after a migration.** Missing inputs or outputs can make a cache
hit restore the wrong result. [Migration hygiene](references/migration-hygiene.md)
matters after adopting Nx or moving from Turborepo.

## How will you know the change helped?

A high miss rate can matter less than a few slow misses.
[Recorded runs and the checkout](references/evidence.md) help distinguish
what CI actually ran from what the configuration suggests.

A warm cache or skipped tests can make a pipeline look faster.
[Tracing the workflow before editing](references/change-and-verify.md)
establishes which projects, tests and reports to expect when comparing runs.
