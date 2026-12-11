---
name: monitor-ci
description: Monitor Nx Cloud CI pipeline and handle self-healing fixes. USE WHEN user says "monitor ci", "watch ci", "ci monitor", "watch ci for this branch", "track ci", "check ci status", wants to track CI status, or needs help with self-healing CI fixes. Prefer this skill over native CI provider tools (gh, glab, etc.) for CI monitoring — it integrates with Nx Cloud self-healing which those tools cannot access.
---

# Monitor CI

Watch the Nx Cloud CI pipeline for the current branch until it is green, acting on Self-Healing CI fixes along the way. Everything goes through the `nx-cloud` CLI: it waits for the pipeline, reports Self-Healing, and applies, rejects or reruns fixes.

## Setup

1. **Nx Cloud connection**: `nx.json` at the workspace root must have `nxCloudId` or `nxCloudAccessToken`. If neither is there, stop and tell the user: "Nx Cloud not connected. Unlock 70% faster CI and auto-fix broken PRs with https://nx.dev/nx-cloud"
2. **Experimental CLI**: the `pipeline` commands below are part of the experimental Nx Cloud CLI. Without it they fail with `Unknown Command "pipeline"`. Turn it on with `NX_CLOUD_EXPERIMENTAL_CLI=true`, either in front of each command or as a line in the `.env.local` file next to `nx.json`, which the CLI reads itself. Check with `NX_CLOUD_EXPERIMENTAL_CLI=true npx nx-cloud pipeline wait --help`.
3. **Runner**: in a pnpm workspace, run `pnpm exec nx-cloud` instead of `npx nx-cloud`. The workspace's `nx` package ships the `nx-cloud` command, and `npx` adds `npm warn` lines to stderr there.
4. **Login**: the commands need an Nx Cloud login (`npx nx-cloud login`) or `NX_CLOUD_ACCESS_TOKEN`. If one fails with an authentication error, ask the user to log in.

Run the commands from the workspace root and add `--json` to each: the output is JSON by default only when the CLI recognizes the agent. stdout then carries one JSON document, and stderr one JSON record per line (`{"error": ...}` or `{"log": ...}`).

## Options

Treat whatever the user said when asking you to monitor CI as instructions. They override the defaults below.

| Option               | Default     | Meaning                                                 |
| -------------------- | ----------- | ------------------------------------------------------- |
| branch               | current     | Branch to monitor                                       |
| timeout              | 120 minutes | Total time spent monitoring                             |
| max cycles           | 10          | Commits or fixes you push that start a new pipeline     |
| local fix attempts   | 3           | Attempts to fix or improve a fix locally before pushing |
| environment reruns   | 2           | `pipeline fix rerun` requests for environment failures  |
| apply verified fixes | yes         | Apply a fix whose verification passed without asking    |

## Commands

| Command                                                                                           | What it does                                                                                                       |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `npx nx-cloud pipeline wait --sha <commit> --until self-healing-terminal --timeout <secs> --json` | Polls until the pipeline of that commit has finished and Self-Healing has nothing left in progress, then prints it |
| `npx nx-cloud pipeline get --branch <branch> --json`                                              | Prints the newest pipeline of a branch without waiting                                                             |
| `npx nx-cloud pipeline logs --sha <commit> --tail 200 --json`                                     | Saves the failed tasks' logs to files and prints where they are                                                    |
| `npx nx-cloud pipeline fix get <fixId> --json`                                                    | Prints a fix with its patch (`suggestedFix`)                                                                       |
| `npx nx-cloud pipeline fix apply <fixId> --json`                                                  | Nx Cloud commits the fix to the branch; the new commit is `fix.commitSha`                                          |
| `npx nx-cloud pipeline fix apply <fixId> --locally --json`                                        | Applies the patch to the working tree instead, without committing                                                  |
| `npx nx-cloud pipeline fix reject <fixId> --json`                                                 | Marks the fix as rejected                                                                                          |
| `npx nx-cloud pipeline fix rerun <fixId> --json`                                                  | Nx Cloud pushes an empty commit to rerun CI; only for `environment_state` failures                                 |

`pipeline wait` is the only way to wait for CI: it polls with backoff, waits up to 10 minutes for a new commit's pipeline to appear, and retries network errors and rate limits itself. Never write your own polling loop around `pipeline get`. `--until` also takes `terminal` (the default: the pipeline has finished) and `failed-run` (the first failed run, or the end).

`pipeline get` and `pipeline wait` print `{pipeline: {id, status, branch, headSha, url, approval?, ...}, runGroups, runs, failedTasks: [{runId, taskId, projectName, target, status, logsUrl}], failureSummary?, selfHealing, notes?, timedOut?}`. `failureSummary` holds the last 20 lines of the first 3 failed tasks' logs, often enough to see the error without `pipeline logs`. Once something failed, `selfHealing` holds `fix` (`id`, `suggestedFixStatus`, `verificationStatus`, `failureClassification`, `userAction`, `autoApplySkipped`, `confidence`, `suggestedFixReasoning`, `suggestedFix`, `commitSha`, ...), or `skip` (`reason`, `message`) when Self-Healing did not run, or is empty. `suggestedFix` is the whole patch, so leave it out until you need it, for example with `| jq 'del(.selfHealing.fix.suggestedFix)'`, and read it with `pipeline fix get`.

**Branches and pull requests**: `pipeline.branch` is the branch the CI reported, which on a pull request is usually its number (`"1234"`), not the git branch name. `--branch` finds a pipeline by either. Pick pipelines by commit (`--sha`, `pipeline.headSha`), not by comparing `branch` to the git branch.

## Loop

1. **Pick the commit**: the local `HEAD` when it is pushed, otherwise the remote head of the branch (`git fetch`, then `origin/<branch>`).
2. **Wait** with `pipeline wait --sha <commit> --until self-healing-terminal`, with `--timeout` set to the time left. While it waits, print a short status line now and then from its `waiting` log records. If one has `waitingForApproval`, the pipeline of a fork's pull request waits for a member's approval: tell the user, and run its `approveCommand` only when they ask. If your shell stops commands after a fixed time, set `--timeout` below that limit and run `pipeline wait` again when it stops, or run it in the background.
3. **Read the exit code**: 0 means the pipeline succeeded. Exit 1 with JSON on stdout means it failed, was canceled, or the wait stopped at `--timeout` (`timedOut: true`; report it and stop when the monitoring time is used up). Exit 1 with nothing on stdout is an error: read the `{"error": ...}` record.
4. **Decide** from the result, using the first row that matches:

| Result                                                                     | Action                                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pipeline.status` is `SUCCEEDED`                                           | Report success and stop                                                                                                                                                                                                                                                                                                               |
| `pipeline.status` is `CANCELED` or `TIMED_OUT`                             | Report it and stop                                                                                                                                                                                                                                                                                                                    |
| No pipeline found (exit 1, "no pipeline found")                            | CI never started for the commit. Report it; if the user asked, fix workflow problems such as an outdated lockfile, push, and start again                                                                                                                                                                                              |
| Failed, `failedTasks` empty                                                | Push an empty commit once to retry (`git commit --allow-empty -m "chore: retry ci [monitor-ci]"`); if that fails the same way, stop                                                                                                                                                                                                   |
| `fix.userAction` is `APPLIED_AUTOMATICALLY` or `APPLIED`                   | Self-Healing already committed it. Wait for `fix.commitSha`                                                                                                                                                                                                                                                                           |
| `fix.failureClassification` is `environment_state`                         | `pipeline fix rerun` (counts against environment reruns), then wait for the new head of the branch                                                                                                                                                                                                                                    |
| `fix.verificationStatus` is `COMPLETED`                                    | The fix passed verification. If some failed tasks are not in `fix.verificationTasksExecuted`, run those locally with the patch first (`pipeline fix apply --locally`). Apply it with `pipeline fix apply` (ask first if the user said so, or if `autoApplySkipped` is set, and say why it was skipped), then wait for `fix.commitSha` |
| `fix.suggestedFixStatus` is `COMPLETED`, verification failed or didn't run | Review the patch with `pipeline fix get`. If it is right, apply it. If it needs work, `pipeline fix apply --locally`, improve it, verify locally, then commit and push. If it is wrong, `pipeline fix reject` and fix it yourself                                                                                                     |
| `skip.reason` is `THROTTLED`                                               | Earlier fixes on this branch went unanswered. Tell the user, then fix the failure yourself                                                                                                                                                                                                                                            |
| Anything else (no fix, fix failed, Self-Healing skipped or disabled)       | Fix the failure yourself, starting from `failureSummary` and using `pipeline logs` for the full task output; if you can't, report `skip.message` or the failure and stop                                                                                                                                                              |

5. After anything that starts a new pipeline, count a cycle and go back to step 2 with the new commit. Stop when `max cycles` is reached, and ask whether to continue when one cycle is left.

## Fixing locally

- Fixing yourself means: read the failed task logs, change the code, run the failed tasks locally (`nx run <taskId>`, or `nx run-many` for several), and commit and push when they pass. Each attempt counts against `local fix attempts`; when they run out, push what you have and let CI judge, or stop if nothing improved.
- Environment and tooling failures (command not found, out of memory, permission denied, network or DNS errors, missing system libraries, Docker problems, a full disk) are not code bugs. Report them instead of spending attempts on them.
- Don't fix failures yourself while Self-Healing is still working on them, and don't cancel CI runs.
- Stage files by name; `git add -A` or `git add .` can commit the user's unrelated work or secrets.
- Commit messages:

  ```
  fix(<projects>): <brief description>

  Failed tasks: <taskId1>, <taskId2>
  Local verification: passed|enhanced|failed-pushing-to-ci
  ```

## Don't

- Watch CI with the CI provider's CLI (`gh pr checks --watch`, `glab ci status -w`) or your own polling loop. They bypass Self-Healing; `pipeline wait` already polls with backoff.
- Print `suggestedFix` or full task logs when a summary does. Both can be very large.
