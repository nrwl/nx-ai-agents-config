---
name: ci-optimization
description: Set up or move CI to Nx Cloud CI, improve an open Nx Cloud setup PR on its branch, or optimize existing CI on Nx Cloud CI or another provider using Nx Cloud. Atomize only costly e2e or similar integration suites, keep unit tests grouped, scope per-file caching with @nx-depends-on, vary worker counts within a VM budget, and preserve concurrency constraints during distribution. Use for slow or expensive CI, flaky tasks, splitting or sharding tests, shared dev servers, scheduling constraints, low cache hit rates, broad inputs, worker utilization, stop-after, launch templates, compute and credit trends, recurring checks, and finishing nx init or Turborepo migrations. Use the nx-cloud-api skill for recorded data.
---

# CI optimization

If you opened this file on raw.githubusercontent.com, resolve each relative
link against the URL of the file containing it, including links inside references.

## Where is the repository now?

- **Nx Cloud CI isn't set up yet.** [Move CI to Nx Cloud CI](references/move-to-nx-cloud-ci.md),
  then [run the four checks](references/four-checks.md) in the same change.
  Check and finish any starter workflows in the checkout.
- **Nx Cloud's setup PR is open.** Work on its branch. [Fix a failed pipeline](../monitor-ci/SKILL.md)
  first, then [compare the setup with the original CI](references/move-to-nx-cloud-ci.md#review-a-setup-pr)
  and [run the four checks](references/four-checks.md). Update that PR.
  Don't rerun onboarding or open another setup PR.
- **CI already runs on Nx Cloud CI or another provider with Nx Cloud.**
  Tune the active workflow in place. Start with the [four checks](references/four-checks.md)
  for test splitting, per-file caching, worker counts and concurrency limits.
  Caching and distribution on another provider can work without moving CI.

## Focused questions

- [Too many projects run](references/four-checks.md#other-sources-of-slow-or-unreliable-ci)
- [Splitting tests and sharing servers](references/atomization.md)
- [Cache misses and broad inputs](references/cache-misses.md)
- [Flaky tasks and retries](references/flaky-tasks.md)
- [Workers, scheduling, compute and credits](references/workers.md)
- [Migration hygiene after `nx init` or Turborepo](references/migration-hygiene.md)

Use [recorded data and the checkout](references/evidence.md) to diagnose
problems and [verify changes](references/four-checks.md#verify-the-change).
