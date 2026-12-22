---
name: ci-optimization
description: Set up or move CI to Nx Cloud CI, improve an open Nx Cloud setup PR on its branch, or optimize existing CI on Nx Cloud CI or another provider using Nx Cloud. Atomize only costly e2e or similar integration suites, keep unit tests grouped, scope per-file caching with @nx-depends-on, vary worker counts within a VM budget, and preserve concurrency constraints during distribution. Use for slow or expensive CI, flaky tasks, splitting or sharding tests, shared dev servers, scheduling constraints, low cache hit rates, broad inputs, worker utilization, stop-after, launch templates, compute and credit trends, recurring checks, and finishing nx init or Turborepo migrations. Use the nx-cloud-api skill for recorded data.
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
provider change. Tune it in place, starting with the four checks below.

## Four checks for setup and optimization

A faster run can hide skipped tests or a warm cache. Use the
[four checks](references/four-checks.md) to plan and verify the change,
even without CI history. For a focused question, go straight to the
relevant topic below.

1. **Split expensive integration suites.** Independent specs can run in parallel, while splitting cheap unit tests adds startup time.
2. **Cache split tasks independently.** A change to one feature shouldn't invalidate unrelated specs.
3. **Vary worker counts.** The work left after cache hits determines how many workers can help within the VM budget.
4. **Preserve concurrency limits.** Running conflicting tasks together on one worker can turn reliable tests into flaky ones.

## Where is CI losing time?

- **Too many projects run.** A small change can trigger most of the
  workspace. Check [project selection](references/four-checks.md#other-sources-of-slow-or-unreliable-ci)
  when the affected base or a shared dependency could explain the scope.
- **One suite holds up the pipeline.** An e2e suite that runs as one task
  sets a floor on pipeline time. Check [when to split it](references/atomization.md)
  and whether the specs can share a server without repeated startups.
- **Unchanged work runs again.** Broad inputs can invalidate a costly task
  on every PR. Investigate [cache misses](references/cache-misses.md) when
  repeated runs cost time or a split spec still depends on the whole app.
- **Retries hide failures.** A green pipeline can include several costly
  attempts. Investigate [flaky tasks](references/flaky-tasks.md) when the
  same inputs both fail and pass.
- **Workers sit idle or jobs queue.** More machines can spend credits
  without shortening the run. Check [worker sizing and scheduling](references/workers.md)
  when utilization is low, tasks wait or workers outlive their work.
- **CI changed after a migration.** Missing inputs or outputs can make a
  cache hit restore the wrong result. Check [migration hygiene](references/migration-hygiene.md)
  after adopting Nx or moving from Turborepo to catch lost task settings.

## What would confirm the improvement?

A fully cached run reveals little about scheduling, and a high miss rate
can matter less than a few slow misses. Use [recorded runs and the checkout](references/evidence.md)
to rank time lost and distinguish actual behavior from configuration.
[Verify the change](references/four-checks.md#verify-the-change) on
comparable runs so a drop in coverage doesn't count as a speedup.
