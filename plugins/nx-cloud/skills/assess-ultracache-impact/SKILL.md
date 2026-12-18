---
name: assess-ultracache-impact
description: Use when the user says "assess ultracache impact" or asks how many Nx task runs or how much compute file-based caching could save. Run the bundled local replay on their Nx workspace.
---

# Assess Ultracache impact

Run the [bundled replay](scripts/run.mjs) locally and report the results. Default to the current Nx workspace and the last seven days. Infer the scope from the request, checkout and CI configuration. Start without a questionnaire. Ask only if an unresolved choice would materially change the assessment.

## Select inputs

- Trace CI workflows and scripts to their Nx targets. Inspect resolved parent targets, `dependsOn`, children, cache settings and `metadata.testFileDirectives`. Identify separately cached per-file tests, including non-E2E suites. Keep helpers, builds, report mergers and standalone smoke tests regular even when named `e2e`.
- Look for relevant timings in available exports or authorized CI data. Use the `nx-cloud-api` skill for Nx Cloud reads. Pass `--timings <file.json>` when available, a JSON object mapping exact task IDs to positive mean successful cache-miss durations in milliseconds. Without timings, proceed with counts.
- Default to local Git. For PR requests, prefer an authorized PR attempt export, then the relevant GitHub Actions workflow. If unavailable, run a local Git estimate and label its scope. Check that the checkout contains the required heads, bases and merge bases.

## Run the replay

Use Node 22+ with Nx and TypeScript installed in the selected Git root containing `nx.json`. Set `skill_dir` to the absolute directory containing this `SKILL.md`. From the workspace root, execute this command with the selected options.

```sh
node "$skill_dir/scripts/run.mjs"
```

From elsewhere, add `--workspace /path/to/repo`. File and output paths are relative to the caller. Repeat `--probe <workspace-relative-path>` for single-file estimates outside the totals. Output defaults to a fresh temporary directory unless given `--out <directory>`.

The default replay compares every commit reachable from `HEAD` in the window with its first parent. Override the window with `--since <date>` and discovery with `--targets <comma-separated-list>` including suite parents. A saved `--graph <json>` with matching `--file-map <json>` replaces `--targets`.

### E2E server inputs

An HTTP request does not establish a source import. Look for reliable per-spec coverage, route manifests or explicit test dependencies. When available, pass `--e2e-server-inputs <file.json>`. Map exact shard IDs to server project names and the production files each test exercises. Use workspace-relative paths at HEAD and include shared server inputs such as authentication and startup code.

```json
{
  "store-e2e:e2e-ci--checkout.spec.ts": {
    "store": ["libs/checkout/src/submit.ts", "libs/auth/src/session.ts"]
  }
}
```

The replay follows imports from those files. Verify that each list covers the full test and server pair. Missing inputs can overstate savings. Omit uncertain pairs to retain project-wide server invalidation. The replay still checks shared inputs, suite configuration, fixtures and other servers. Respect `inputs: false` and `ignore-server-inputs`. The mapping changes only the estimate.

Report the mapped and total pairs in `summary.atomized.serverInputs` and explain where the mapping came from. If the user supplies an assumed rerun rate, show it separately as a scenario. Multiply the E2E baseline runs by that fraction. Apply it to baseline E2E compute only when durations are uniform or the user assumes the same fraction of compute. Keep regular targets and other suites unchanged.

### User-selected exclusions

No ignore patterns apply by default. Use only exclusions the user requests. Quote each glob and repeat flags for multiple patterns.

- `--ignore-target 'worker:*'` matches Nx target names, including prerequisites and conventional shard parents (the name before `--`). It excludes matching tasks and keeps all changes.
- `--ignore-project 'legacy-*'` matches Nx project names and excludes their tasks and changed files.
- `--ignore-path 'docs/**'` excludes changed files by workspace-relative path.

For mixed changes, replay the remaining paths. Remove a change from the denominator only when project or path patterns exclude every changed file.

### Optional run data

Choose at most one of these options. All support `--since` and `--timings`.

- `--pr-runs <file.json>` accepts an array with unique `id`, PR number `pr`, ISO `startedAt`, full PR head `sha` and `baseSha` per attempt. Include scheduled `taskIds` (hits and misses) when known. An empty list skips the attempt. Same-head, same-base retries retain recorded `misses` (exact executed task IDs) and otherwise assume a warm cache.
- `--github-workflow ci.yml` uses authenticated `gh` for one workflow's `pull_request` runs created in the window, including retries. Select the actual CI workflow. It uses each run's `head_sha` and the linked PR base, which may have advanced. Report `summary.github.unlinked`. Above 1,000 runs use an export or narrow the window and disclose it.
- `--pr-base origin/main` models one possible run per first-parent branch commit since the merge base, within the window. Branch and GitHub modes lack actual task schedules and retry misses.
- `--ci <file.json>` pairs successful observations with commit replay. Supply an array with full `sha`, `taskId`, `status` (`hit`, `miss` or `skipped`) and optional `durationMs`. Matched timed misses supply missing task means.

The first eligible PR push uses `base...head`. Later pushes compare PR-relative file versions with the previous observed push. Never multiply a landed diff by run count or add overlapping PR and main-branch estimates.

## Verify the replay

Read the JSON summary on stdout and `report.md`. Compare `selection` and the Nx task graph with CI. Check `suites` and `rows[].atomized` in `details.json`, `atomized.csv` when present and all warnings. Verify complete child IDs and files, shared inputs, suite configuration, imported helpers and server directives such as `inputs: false` and `ignore-server-inputs`.

Rerun with repeatable `--atomized <project>:<parent>` for missed suites or `--regular <project>:<parent>` for false positives. Verify the result and disclose incomplete groups.

The replay indexes each cacheable task's configured inputs once against the current Nx graph, file map and committed sources at `HEAD`. **Project-based** includes matching files across transitive dependency projects. **File-based** traces imports from the task's own inputs through aliases to defining files. Both honor selected test helpers and shared inputs, ignore changes to pure re-export files and retain coarse dependencies where needed. The replay assumes a warm cache and executes no Nx tasks.

For a separate sensitivity check, rerun with `--assume-outputs-change`. This assumes each invalidated prerequisite changes matching outputs read by dependent tasks. Label this assumption separately from the default result.

## Report results

Lead with **combined compute saved** from `summary.combined.computeReductionPct`. It weights all regular targets, including those beyond the top five, and split suites by duration. Compare project-based tasks plus all-or-nothing suites with file-based tasks plus atomized shards. If timings are incomplete or the baseline is zero, explain why the estimate is unavailable. Never infer time savings from counts.

Show the following tables, omitting empty sections.

### Regular targets

`Target | Project-based | File-based | Fewer tasks executed (%) | Less compute used (%)`

Use `summary.top.targets` (up to five) and their subtotal `summary.top.total`. State the ranking from `summary.top.rankedBy`, project-based compute with complete timings or project-based executions otherwise. `summary.targets` covers all regular targets, excluding shards.

- Show modeled **cache hits plus skips** as counts and percentages of tracked tasks × included commits or attempts. Recorded `taskIds` define the scheduled set. Otherwise project-based invalidations approximate it. Only the combined hits plus skips are comparable across sources.
- Use `reductionPct` for the percentage of project-based executions avoided. Show an em dash for a zero baseline.
- Omit the compute column unless a displayed target has a non-null `computeReductionPct`. Use that value for fully timed rows and subtotals and an em dash elsewhere.

### Atomized suites

`Suite | All or nothing | File-based atomized`

Use `summary.atomized.suites` and `summary.atomized.total`. Show shard execution counts (`allOrNothing`, `fileBased`). Add hours only with full timing coverage for that row or total (`allOrNothingMs` and `fileBasedMs` divided by 3,600,000).

Count the full suite once per affected project, parent, configuration and change. Project inputs can invalidate a suite even when no individual file misses. A baseline-only entry in `rows[].atomized` has an empty `fileBasedTasks` array. File-based compute includes only missed shards.

### Coverage

Share the report path, replay dates, commits or attempts, targets and material warnings such as shallow history, unmatched paths or unresolved imports. Report the applied patterns from `summary.ignore` and the number of fully excluded changes from `summary.ignoredChanges`. For PRs, check `prs.csv` and `pr-runs.csv` and report `summary.prCoverage`, including supplied and replayed attempts, distinct PRs, retries and exclusions. State each data source's dates, scope and timing coverage separately. Distinguish observed CI results from modeled savings.
