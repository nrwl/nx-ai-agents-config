# Moving CI to Nx Cloud CI

A good starting point is the workflow that checks each pull request into
the default branch, often also on pushes to it. The user's request and
the repo tell you how much else to move. [Nx Cloud CI setup](https://nx.dev/docs/getting-started/setup-ci)
currently requires a github.com repository. Check the workspace connection
and whether Nx Cloud CI is enabled.

## What moves together?

The primary workflow may call reusable workflows, local actions and
package scripts. Following those calls reveals the actual checks. It also
helps to look in the other direction. Which branch rules, downstream
workflows and artifact consumers depend on this workflow?

Before editing, a short summary gives the user a chance to correct the
scope. For example, “I'd move `ci.yml` and
`e2e.yml` together because they check the same changes. I'd leave the
nightly benchmarks, releases and deploys with their secrets on GitHub.
The deploy currently waits for `ci.yml`, so its trigger needs to change.”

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

Compare any existing `.nx/pipelines/ci.yaml` with the actual commands.
A starter `lint test build` can miss code generation, database setup,
type checks or non-Nx scripts. The [configuration reference](https://nx.dev/docs/reference/nx-cloud/ci-config)
covers hosted `on` and `jobs`, including `PR`, `PUSH`, `MERGE_GROUP` for
merge queues and [`SCHEDULE`](https://nx.dev/docs/kb/nx-cloud-ci-scheduled-runs).
Match branch, tag, path and event filters where applicable.

The [GitHub Actions migration guide](https://nx.dev/docs/kb/migrate-from-github-actions)
maps common steps. These details are easy to miss.

- Compare the launch template with the repo's runtime versions, package
  manager, install steps and tools. Check timeouts, environment variables,
  secret references and where reports and artifacts go. GitHub Marketplace
  actions may need a script or an Nx Cloud step template.
- Nx Cloud CI supplies `NX_CLOUD_ACCESS_TOKEN`, `NX_BASE` and `NX_HEAD`.
  `nx affected` needs some checkout history to compute file changes.
- Existing distribution settings belong under the job's `workers` in place
  of external start and stop commands. Check launch templates, assignment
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

A representative hosted run shows which checks Nx Cloud actually ran.
Compare it with the old workflow for each relevant event, including the
merge queue if used. Once coverage is confirmed, switch required checks
to the new status and retire only the external jobs or triggers it replaces.
Look for duplicate runs and confirm the retained workflows still start.
If a run or branch rule change is pending, say what remains.
