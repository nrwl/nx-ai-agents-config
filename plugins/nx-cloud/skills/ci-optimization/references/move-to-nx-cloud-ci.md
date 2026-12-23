# Moving CI to Nx Cloud CI

A good starting point is the workflow that checks each pull request into
the default branch, often also on pushes to it. The user's request and
the repo tell you how much else to move. [Nx Cloud CI setup](https://nx.dev/docs/getting-started/setup-ci)
currently requires a github.com repository. If the repo has no Nx Cloud
workspace, run `npx nx-cloud onboard --json` from the checkout. Terminal
onboarding leaves CI setup to the local agent. If given a resumable command,
use it as supplied and wait for connection before editing files.

A push only starts a hosted run when Nx Cloud CI is enabled and the
Nx Cloud GitHub App connects this workspace to this repository. From the
checkout, `npx nx-cloud onboard status` says whether a run can start and,
if not, what's missing and where the user can fix it.

## Review a setup PR

Stay on the existing PR branch. Do not rerun onboarding or open a second
setup PR. Use [monitor-ci](../../monitor-ci/SKILL.md) to
diagnose and fix any failed pipeline first. Compare the branch with its
base to find checks the starter pipeline missed or left running twice.
Follow the steps below on that branch, starting with the original workflow.

## What moves together?

The primary workflow may call reusable workflows, local actions and
package scripts. Following those calls reveals the actual checks. It also
helps to look in the other direction. Which branch rules, downstream
workflows and artifact consumers depend on this workflow?

- **Checks split across files or jobs.** When triggers, filters and
  setup match, one pipeline can install once and let Nx order the tasks.
  Compatible `nx affected` calls can share a target list. Keep the scope of
  `run-many`, project selections, exclusions and configurations intact.
- **Different requirements.** A particular OS, image, service container
  or a dependency Nx can't see (testing a preview after it's deployed)
  can call for a separate job. Compare matrix entries, conditions and
  `needs` before combining jobs. Flag any coverage the new setup would lose.
- **Different purpose or trigger.** Path-specific checks, scheduled suites,
  manual runs, publishing and maintenance often make sense on their own.
  For a mixed workflow, moving just the checks may be enough.

## Translate the checks

New pipeline definitions go in `.nx/pipelines/` (usually `ci.yaml`). Nx Cloud CI still
reads the older `.nx/workflows` folder. Compare any existing definition
with the actual commands before adding one.
A starter `lint test build` can miss code generation, database setup,
type checks or non-Nx scripts. The [configuration reference](https://nx.dev/docs/reference/nx-cloud/ci-config)
covers hosted `on` and `jobs`, including `PR`, `PUSH`, `MERGE_GROUP` for
merge queues and [`SCHEDULE`](https://nx.dev/docs/kb/nx-cloud-ci-scheduled-runs).
Match branch, tag, path and event filters where applicable. Keep every
existing test in scope.

Both `on` and `jobs` are maps keyed by name. A list under `on` is invalid.
When PRs and main run the same commands, one file with both triggers
needs no conditions. When they differ, separate files avoid repeating
event conditions. A job skipped by `if` still starts a machine, while an
unmatched file starts none.

For example, this repository tests affected projects on PRs and all
projects on pushes to main. It keeps the PR checks in the existing
`.nx/pipelines/ci.yaml` from onboarding.

```yaml
# .nx/pipelines/ci.yaml
name: CI
on:
  pull-requests:
    event: PR
jobs:
  test:
    runs-on: linux-medium-js
    steps:
      - run: npx nx affected -t test
```

```yaml
# .nx/pipelines/main.yaml
name: Main
on:
  main-pushes:
    event: PUSH
    branches: [main]
jobs:
  test:
    runs-on: linux-medium-js
    steps:
      - run: npx nx run-many -t test
```

PRs report `Nx Cloud: CI` only. Requiring `Nx Cloud: Main` on PRs would
block them. For a merge queue, include `MERGE_GROUP` in the required
pipeline. A main-only deploy can use `needs: test` in the main file.

Both files can [import shared templates](https://nx.dev/docs/reference/nx-cloud/ci-config#import-a-section-from-another-file)
with `launch-templates: .nx/workflows/agents.yaml` and
`worker-templates: .nx/workflows/workers.yaml`. The latter file holds
the named entries without a `worker-templates` wrapper.

Adapt triggers, templates and commands to the repository. Before pushing,
validate the complete file against the [Nx Cloud CI schema](https://cloud.nx.app/nx-cloud/static/schemas/workflow.schema.json).
Parsing YAML alone won't catch a list where a map is required.

The [GitHub Actions migration guide](https://nx.dev/docs/kb/migrate-from-github-actions)
maps common steps. These details are easy to miss.

- Compare the launch template with the repo's runtime versions, package
  manager, install steps and tools. Check timeouts, environment variables,
  secret references and where reports and artifacts go. GitHub Marketplace
  actions may need a script or an Nx Cloud step template.
- Nx Cloud CI supplies `NX_CLOUD_ACCESS_TOKEN`, `NX_BASE` and `NX_HEAD`.
  `nx affected` needs some checkout history to compute file changes.
- Existing distribution settings belong under the job's `workers` in place
  of external start and stop commands. [Preserve task capacity](workers.md#moving-an-existing-pool)
  when translating agent counts. Check launch templates, assignment
  rules and whether `stop-after` still covers the last distributed command.
- If [Self-Healing CI](https://nx.dev/docs/features/ci-features/self-healing-ci)
  was on with external CI, it keeps working without separate setup.
  Nx Cloud CI handles `nx fix-ci` automatically, so leave that step out.

## Switch over without losing a check

For a GitHub deploy that waited on the old workflow via `workflow_run`,
one option is to start on the release branch push and wait for the Nx Cloud
commit status on that exact push SHA. The context is `Nx Cloud: <pipeline name>`,
for example `Nx Cloud: CI` for `name: CI`. Only a current success for that
push lets the deploy proceed. A missing, stale or failed status blocks it.
If a PR can report the same context on the same SHA, a distinctly named
push-only pipeline can disambiguate them. Deploy the checked SHA and account
for any artifacts the old workflow supplied.

Replace the GitHub Actions workflows, jobs or triggers the pipeline covers
in the same PR. Keep release, deploy and other workflows it doesn't cover.

## Tune and verify the setup

Work through [the optimization topics](../SKILL.md#what-makes-ci-fast)
in the same change, even without CI history. [Verify the change](change-and-verify.md#verify-the-change)
against the original workflow.

For local setup, open a pull request. For an existing setup PR, push to
its branch. If you can't push there, ask for write access or
propose the changes from your own branch against the setup branch.
[Watch the pipeline](../../monitor-ci/SKILL.md) and fix failures.
Leave merging to the user.

Before recommending a merge, require a green hosted run and compare its
checks with the old workflow for each relevant event, including the merge queue if used.
In `npx nx-cloud api cipes -f headSha=<sha>`, only hosted runs have
`links.ciExecution`. GitHub Actions runs reporting to Nx Cloud also appear
here. Switch required checks to the new status, check for duplicates and
confirm the retained workflows still start. Flag any pending runs or rule changes.
See [when to stop tuning](change-and-verify.md#when-to-stop-tuning).
