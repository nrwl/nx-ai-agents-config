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
[Move CI to Nx Cloud CI](references/move-to-nx-cloud-ci.md) with the
original checks and triggers intact. Finish any starter workflows in the
checkout and tune them in the same PR.

**Nx Cloud's setup PR is open.** A second setup would leave two competing
versions of the workflow. Stay on the PR branch and [fix a failed pipeline](../monitor-ci/SKILL.md)
first. [Compare the setup with the original CI](references/move-to-nx-cloud-ci.md#review-a-setup-pr)
to catch missing or duplicate checks, then tune that PR. Don't rerun
onboarding or open another setup PR.

**CI already runs on Nx Cloud CI or another provider with Nx Cloud.**
Caching and distribution can speed up the current workflow without a
provider change. Tune the active workflow in place.

## What makes CI fast?

For setup and general optimization, cover every topic in this section,
even without CI history. For a focused question, go straight to the
relevant topic.

**Split expensive integration suites.** An e2e suite that runs as one task
sets a floor on pipeline time. [Split costly independent specs](references/atomization.md)
and share their servers, but keep cheap unit tests grouped to avoid
repeated startup costs.

**Cache split tasks independently.** Broad inputs can make a change to
one feature rerun every spec. [Narrow each split task's hash](references/cache-misses.md#narrow-a-split-tasks-hash)
where its dependencies are clear. For recurring misses, prioritize the
tasks that lose the most time.

**Vary worker counts.** Idle workers spend credits, while too few workers
leave independent tasks waiting. [Size the pool](references/workers.md#size-the-pool)
for the work left after cache hits and the available VM budget.

**Preserve concurrency limits.** Tests that reset the same database can
fail when they overlap. [Keep conflicting tasks apart](references/workers.md#preserve-concurrency-constraints)
without serializing unrelated work.

## Where else can CI lose time?

**Too many projects run.** If a small change triggers most of the workspace,
[review project selection](references/change-and-verify.md#when-too-many-projects-run)
for a wrong affected base or an overly broad dependency.

**Retries hide failures.** A green run can include several costly attempts.
Investigate [flaky tasks](references/flaky-tasks.md) when the same inputs
both fail and pass. Rank by time lost to retries and inspect failed
attempts before assigning a cause.

**CI changed after a migration.** Missing inputs or outputs can make a cache
hit restore the wrong result. Review [migration hygiene](references/migration-hygiene.md)
after adopting Nx or moving from Turborepo.

## How will you know the change helped?

A high miss rate can matter less than a few slow misses. Use
[recorded runs and the checkout](references/evidence.md) to rank time lost
and distinguish actual behavior from configuration.

A warm cache or skipped tests can make a pipeline look faster. Before
editing, [trace the workflow and plan how to verify the change](references/change-and-verify.md).
Confirm project selection, preserve coverage and compare equivalent runs.
