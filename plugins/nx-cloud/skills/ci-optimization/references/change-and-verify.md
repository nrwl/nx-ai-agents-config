# Change and verify CI

If the user asks for an assessment, report the gaps.
When asked to optimize the repo, implement the missing pieces and verify them.

Read the active workflow through to the Nx commands, worker setup and
selected configurations. Check the installed Nx and plugin versions and
the resolved targets. Preserve the tests, coverage, reports, triggers and
base branch. Check existing concurrency limits before changing how tests
are split or distributed. Keep working configuration and change only
what's needed.

Use [recorded data and the checkout](evidence.md) to verify findings.
If a history lookup fails, report that the data is unavailable and
continue with local checks and provisional sizing. Keep the configured
workspace ID. An unavailable history is different from a verified empty
history.

## Check defaults before adding configuration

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

## When too many projects run

Check the selection in `nx affected` and any
unfiltered `run-many`. Nx Cloud CI sets the affected base. On external CI
check the last successful main-branch commit (`nrwl/nx-set-shas` or
`NX_BASE` and `NX_HEAD`). Look for excessive project dependencies such as
a shared barrel library. [Affected](https://nx.dev/docs/features/ci-features/affected)

## Verify the change

Start with resolved targets and focused input checks before running whole
suites. For scoped E2E, follow the
[per-spec input and cache checks](cache-misses.md#verify-a-split-task).
For other split suites, confirm a miss and then a hit on a representative
child with caching enabled.

If Nx requires Cloud to run an aggregate locally, inspect its graph and
execute the exact child names from it with `nx run-many -t <child1> <child2>`.
Confirm that the expected number of tests actually ran.

Reserve `--skip-nx-cache` for a one-off local run that must execute fresh.
It bypasses reads and writes and fails on Nx Cloud CI jobs with Workers.
Keep caching and distribution enabled for pipeline comparisons.

Compare representative baseline and changed pipelines with the same
measurement boundaries. [monitor-ci](../../monitor-ci/SKILL.md) watches a
real run. Check file coverage, server reuse, per-child hits and misses,
worker counts and shutdown. Report wall time, VM minutes and cache hits
with counts. Account for warm caches, changed task counts and retries.
A fully cached or empty affected run gives little evidence about scheduling.
If CI hasn't run yet, label the sizing provisional and list the checks
that still need a run.

## When to stop tuning

A green pipeline with the original coverage and worker sizes that fit the
workload and budget is enough for the setup PR. Use cache misses and
worker timings from normal runs. Never push cache-busting commits just
to measure a cold run. If the run was fully cached, say what remains
unknown and suggest what to compare on the next representative run.

Update the PR description with the final result, evidence and any
follow-up suggestions before handing it back.

## Report the result

Report what was already working, what changed, how you
verified it and any gaps. Explain which suites you split or kept grouped
and why. Include evidence of server reuse where applicable, the number of
children with scoped inputs, worker counts and VM ceiling. For each
concurrency limit, report the reason and how it is preserved.

## Following up

[nx-cloud-cache-investigator](../../nx-cloud-cache-investigator/SKILL.md) explains one cache miss in depth, and
[nx-cloud-ci-failure-review](../../nx-cloud-ci-failure-review/SKILL.md) one failed pipeline. Link the recorded data that
supports each finding.
