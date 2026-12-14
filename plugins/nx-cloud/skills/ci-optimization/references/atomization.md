# Atomize only heavy e2e and similar integration suites

## Decide whether to split

Start with the unit and e2e commands that CI runs, including scripts,
matrices and custom targets. Confirm the workspace is connected to Nx
Cloud. Use `nx show project <name> --json` to identify
the current target, plugin, split aggregate and children. A plugin entry
alone doesn't show that CI runs the split suite.

Keep ordinary unit tests on their existing targets. A slow unit target
can contain thousands of cheap tests. Splitting those files repeats
runner startup, scheduling and cache work for little benefit. Preserve
working splits already in CI. Flag questionable ones for review.

For a new split, check both the work per file and the number of tasks.

- Look for a small or moderate set of independent specs that each do
  expensive work, such as a browser journey or an integration scenario
  against real services. A browser runner alone doesn't establish cost.
- Use recent uncached per-file times or test reports. If CI only records
  suite totals, inspect the specs and time representative files locally
  where practical. Separate shared setup from work each file performs.
  Without timing data, require clear evidence of costly work per file.
- Compare the number of children with available worker capacity and the
  overhead of launching, scheduling and caching each task. A single file
  offers no parallelism. If only a few files are slow, isolate those when
  the runner supports it safely. Otherwise leave the suite grouped.

For example, twelve independent checkout flows taking a minute each
are good candidates. Two thousand short assertions or a suite dominated
by one database setup should stay grouped. If nothing qualifies, continue
with caching and worker sizing for the current task graph.

## Wire eligible suites into CI

1. Scope the runner's plugin to the selected suites. Avoid enabling
   atomization across every project that uses the same runner.
   Preserve existing options. If no plugin is registered, use the matching
   version's setup and check for conflicts with manual targets.
2. Compare the children reachable from the aggregate with the runner's
   test discovery. Inspect the graph with a command such as
   `nx run shop-e2e:e2e-ci --graph=stdout`. Check fixtures, setup projects,
   browser selection, retries, coverage thresholds and report merging.
   Give each file distinct outputs so parallel tasks and cache restores
   can coexist.
3. Run the aggregate in the same CI step with equivalent test selection.
   For example, change `nx affected -t test e2e` to
   `nx affected -t test e2e-ci` when all selected e2e projects qualify
   and have the replacement. In a mixed workspace keep the original
   e2e invocation for unsplit projects only. Check the
   task graph for duplicate suites or dropped projects and update any
   target-based worker rules and shutdown conditions.
   If splitting bypasses a wrapper script, preserve its setup on the
   machine that runs the tests. Check where browser binaries and system
   dependencies are installed and whether they reach each worker.
4. [Share local servers through continuous dependencies](#share-a-server-and-preserve-readiness).
5. Verify per-file caching with
   [@nx-depends-on](cache-misses.md#narrow-a-split-tasks-hash).

If an eligible suite's runner lacks atomization, explain the gap and
consider a fixed number of shards with the runner's own `--shard=i/n`
option where supported.

## Recognize what the runner actually infers

| Runner     | What to check in the installed plugin and resolved project                                                                                                                          |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Playwright | `@nx/playwright/plugin` reads Playwright config and normally uses `e2e-ci` as `ciTargetName`. Check test discovery and any Playwright setup projects.                               |
| Cypress    | `@nx/cypress/plugin` reads Cypress config. For e2e splitting with `nxE2EPreset`, check `ciWebServerCommand` and the spec patterns. The default CI target name is `e2e-ci`.          |
| Jest       | `@nx/jest/plugin` needs a configured `ciTargetName` on versions supporting atomization.                                                                                             |
| Vitest     | `@nx/vitest` needs a configured `ciTargetName` on versions supporting atomization. Check the installed plugin's discovery options against the suite's include and exclude patterns. |
| Gradle     | For current `@nx/gradle`, check `ciTestTargetName` and the inferred CI tasks for the existing test and build commands.                                                              |

Jest, Vitest and Gradle can run heavy integration suites as well as
unit tests. Check what the selected target runs before configuring it.

If no children appear, check plugin scope and discovery patterns against
the runner's file list. Fix inference before switching CI.
[Nx Atomizer](https://nx.dev/docs/kb/split-e2e-tasks)

## Use history to prioritize and verify

For eligible suites, use `task-stats` with `isCI=true` and
`percentiles=50` and `95` to find the suites with the most miss time.
Sum each day's miss count times its mean miss duration. Compare daily
p50 and p95 to see how much durations vary. For sharded suites check
whether a slow shard delays the whole group. Suite totals alone cannot
tell you how expensive individual files are.

Trace the tasks that determine when the pipeline finishes. Follow
`links.dependencies` for distributed tasks and compare start and end
times with concurrent work. A long task can finish while another chain
still runs. Where edges are unavailable, use the matching checkout's task
graph and label the critical path an estimate. Compare the slowest piece,
summed miss time, per-file startup cost and pipeline wall time after splitting.

## Share a server and preserve readiness

For each local app or API the suite starts, reuse a single Nx serve
target across all specs that need it. Mark the long-running **server**
target `continuous: true`. Keep test targets finite. Preserve any builds
the server consumes. If tests already use a deployed endpoint, keep
that setup and skip local server startup.

Every atomized child must depend on the same server task, including
when run alone on a retry. A dependency on the aggregate alone cannot
ensure this. Prefer dependencies inferred by the runner plugin. When
inference is missing, fix the runner configuration or add the dependency
to the matching child targets, preserving their existing `dependsOn`
entries. Remove redundant per-spec start and stop commands once Nx owns
the server lifecycle.

Check readiness as well as startup. On Nx versions that support it, keep
or set a target-level `readyWhen` check on the server and verify that each
child waits with `waitFor: "ready"`. Otherwise preserve an equivalent
readiness check before the tests run. Without it, the runner can probe
too early and start a second server.
[Continuous task dependencies and readiness](https://nx.dev/docs/reference/project-configuration#continuous)

- For Playwright inference, use a plain Nx command such as
  `nx run shop:serve-static`, set `webServer.reuseExistingServer: true`
  in CI, and check the URL. The current plugin recognizes Nx commands
  without extra flags and web server entries without `wait` or `env`.
  Put required flags on the Nx target itself. Check the inferred
  readiness task or the runner's readiness behavior for the installed
  version. Older Nx-generated configs may use
  `reuseExistingServer: !process.env.CI`. That evaluates to false in CI,
  so Nx skips server task inference and each atomized file starts its
  own server. [Playwright web server readiness](https://nx.dev/docs/kb/playwright-web-server-readiness)
- For Cypress, use an Nx command in the preset's `ciWebServerCommand`,
  keep server reuse enabled in `webServerConfig`, and preserve the
  preset's `setupNodeEvents` and the matching endpoint. Verify the
  dependency and actual reuse since a custom preset can change behavior.
  [Nx Cypress configuration](https://nx.dev/docs/technologies/test-tools/cypress/introduction)

For example, keep the existing command and options on `shop:serve-static`
and configure the readiness check for its actual URL.

```json
{
  "targets": {
    "serve-static": {
      "continuous": true,
      "readyWhen": { "url": "http://localhost:4200" }
    }
  }
}
```

In the Playwright config, point `webServer` at that target and use the
same URL the server exposes.

```ts
webServer: {
  command: 'npx nx run shop:serve-static',
  url: 'http://localhost:4200',
  reuseExistingServer: true,
},
```

Check the resolved graph under the CI environment with
`nx run shop-e2e:e2e-ci --graph=stdout`. On versions that expose
`tasks.continuousDependencies`, inspect each `e2e-ci--…` entry. In this
example they should all point to `shop:serve-static`. The expected
`dependsOn` entry on each child looks like this when using Nx readiness.
Keep it if already inferred.

```json
{ "projects": ["shop"], "target": "serve-static", "waitFor": "ready" }
```

Run two different children with fresh input hashes in **one Nx invocation**
on one worker with caching enabled. Check logs or process IDs for one
startup per server, both specs executing and no restart between them.
Separate workers can each start their own server. If only the graph
was checked, report runtime reuse as unverified.

If specs share a mutable database or port and cannot run safely together,
isolate the resource or use `scheduling-constraints` with `cannot-run-with` on the
`worker-templates` entry to keep conflicting tasks from overlapping on
one worker. Match the atomized target names and include the same task
group in `cannot-run-with` if its tasks conflict with each other. Set
`parallelism: false` on a target when it needs exclusive execution on
its machine.
[Nx project configuration](https://nx.dev/docs/reference/project-configuration)
