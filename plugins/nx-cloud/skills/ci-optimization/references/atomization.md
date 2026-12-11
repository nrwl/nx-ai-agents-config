# Run atomized suites in CI

## Check every suite

Start with the unit and e2e commands that CI runs, including scripts,
matrices and custom targets. Confirm the workspace is connected to Nx
Cloud. For each project use `nx show project <name> --json` to identify
the current target, plugin, split aggregate and children. A plugin entry
alone doesn't show that CI runs the split suite.

1. Configure the installed runner's plugin to infer missing children.
   Preserve existing options. If no plugin is registered, use the matching
   version's setup and check for conflicts with manual targets.
2. Compare the children reachable from the aggregate with the runner's
   test discovery. Inspect the graph with a command such as
   `nx run shop:test-ci --graph=stdout`. Check fixtures, setup projects, browser selection,
   retries, coverage thresholds and report merging. Each file needs
   distinct outputs so parallel tasks and cache restores can coexist.
3. Run the aggregate in the same CI step with equivalent test selection.
   For example, change `nx affected -t test` to `nx affected -t test-ci`
   when every selected project has the replacement. In a mixed workspace
   keep the original invocation for unsplit projects only. Check the
   task graph for duplicate suites or dropped projects and update any
   target-based worker rules and shutdown conditions.
   If splitting bypasses a wrapper script, preserve its setup on the
   machine that runs the tests. Check where browser binaries and system
   dependencies are installed and whether they reach each worker.
4. Verify per-file caching with
   [@nx-depends-on](cache-misses.md#narrow-a-split-tasks-hash).

If the runner lacks atomization, explain the gap and consider a fixed
number of shards with the runner's own `--shard=i/n` option where supported.
For an existing split, check coverage and cache behavior before changing it.

## Recognize what the runner actually infers

| Runner     | What to check in the installed plugin and resolved project                                                                                                                          |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Playwright | `@nx/playwright/plugin` reads Playwright config and normally uses `e2e-ci` as `ciTargetName`. Check test discovery and any Playwright setup projects.                               |
| Cypress    | `@nx/cypress/plugin` reads Cypress config. For e2e splitting with `nxE2EPreset`, check `ciWebServerCommand` and the spec patterns. The default CI target name is `e2e-ci`.          |
| Jest       | `@nx/jest/plugin` needs a configured `ciTargetName` on versions supporting atomization.                                                                                             |
| Vitest     | `@nx/vitest` needs a configured `ciTargetName` on versions supporting atomization. Check the installed plugin's discovery options against the suite's include and exclude patterns. |
| Gradle     | For current `@nx/gradle`, check `ciTestTargetName` and the inferred CI tasks for the existing test and build commands.                                                              |

For example, set `ciTargetName` on the existing Jest plugin in `nx.json`.
Vitest uses the same option on `@nx/vitest`.

```json
{ "plugin": "@nx/jest/plugin", "options": { "ciTargetName": "test-ci" } }
```

If no children appear, check plugin scope and discovery patterns against
the runner's file list. Fix inference before switching CI.
[Nx Atomizer](https://nx.dev/docs/kb/split-e2e-tasks)

## Use history to prioritize and verify

If CI executions exist, use `task-stats` with `isCI=true` and
`percentiles=50` and `95` to find the suites with the most miss time.
Sum each day's miss count times its mean miss duration. Compare daily
p50 and p95 to see how much durations vary. For sharded suites check
whether a slow shard delays the whole group.

Trace the tasks that determine when the pipeline finishes. Follow
`links.dependencies` for distributed tasks and compare start and end
times with concurrent work. A long task can finish while another chain
still runs. Where edges are unavailable, use the matching checkout's task
graph and label the critical path an estimate. Compare the slowest piece,
summed miss time, per-file startup cost and pipeline wall time after splitting.

## Share a server and preserve readiness

Check the target the runner's CI config actually starts. For Nx-managed
startup, resolve it to a continuous target such as `shop:serve-static`
and check the split tasks' graph for the corresponding dependencies.
Preserve any build this server consumes. Use a configured port and a
readiness check for the test URL. `continuous: true` describes the
lifecycle and by itself says nothing about when an endpoint responds.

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

For example, set `continuous` on the existing `shop:serve-static`
target in the app's project configuration and keep its serving options.

```json
{ "targets": { "serve-static": { "continuous": true } } }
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

Test several files together on the same worker. If they share a mutable
database or port and cannot run safely together, isolate the resource or
use `scheduling-constraints` with `cannot-run-with` on the
`worker-templates` entry to keep conflicting tasks from overlapping on
one worker. Match the atomized target names and include the same task
group in `cannot-run-with` if its tasks conflict with each other. Set
`parallelism: false` on a target when it needs exclusive execution on
its machine. Worker-local server reuse can coexist with
one server startup on each of several workers. Use task and worker logs
to distinguish that from a startup per spec.
[Nx project configuration](https://nx.dev/docs/reference/project-configuration)
