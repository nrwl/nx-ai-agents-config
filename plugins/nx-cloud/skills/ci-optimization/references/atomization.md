# Atomize or shard long tasks, and share their servers

A long task that runs in most pipelines holds up a worker, and often the
critical path, however many workers there are. Splitting it lets Nx Cloud
spread the pieces across workers, cache each one on its own and retry only
the file that failed. [Atomizer](https://nx.dev/docs/features/ci-features/split-e2e-tasks)

## Find candidates

From `task-stats` with `isCI=true` and `percentiles=50` and `95`, summed over
the window per project and target:

- long: a high p50 and p95 `cacheMissMs`;
- often run: a high `totalCount` with a high `cacheStatusRatio.cacheMiss`, so
  the long run is paid often;
- not split yet: no sibling targets such as `e2e-ci--<file>` or
  `test-ci-group-<n>` exist.

Rank by miss time: misses (`totalCount` × `cacheMiss`) × p50. A p95 far above
p50 means the duration depends on the change (affected files, a cold service)
more than on the target's size; splitting helps less there. Percentiles are
per day; compare days rather than averaging them.

A target that is already sharded can still be a finding: when its shards'
durations differ widely, the slowest one sets the pace, and balancing them by
duration helps more than adding shards.

To check a candidate is on the critical path, compare its duration with the
pipeline's (`npx nx-cloud pipeline get <id>`).

## Atomizer or sharding

Read the target in a checkout (`nx show project <name> --json`): its executor or
command, and the plugin that infers it.

- **Atomizer** splits a test or e2e target into one task per file. The inferred
  targets of `@nx/jest`, `@nx/vitest`, `@nx/vite`, `@nx/playwright` and
  `@nx/cypress` get it from the plugin's `ciTargetName` option in `nx.json`;
  CI then runs the `ciTargetName` target instead.
- **Sharding** splits the target into a fixed number of targets, each running
  one share of the tests with the runner's own option (`--shard=i/n` in Jest,
  Vitest and Playwright). It suits runners or projects Atomizer can't split,
  and very many small test files, where per-file startup would dominate.

Measure the effect afterwards: the split targets' summed miss time, the
slowest piece, and the pipeline duration, against a window before the change.

## Recognize what the runner actually infers

| Runner     | What to check in the installed plugin and resolved project                                                                                                                          |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Playwright | `@nx/playwright/plugin` reads Playwright config and normally uses `e2e-ci` as `ciTargetName`. Check test discovery and any Playwright setup projects.                               |
| Cypress    | `@nx/cypress/plugin` reads Cypress config. For e2e splitting with `nxE2EPreset`, check `ciWebServerCommand` and the spec patterns. The default CI target name is `e2e-ci`.          |
| Jest       | `@nx/jest/plugin` needs a configured `ciTargetName` on versions supporting atomization.                                                                                             |
| Vitest     | `@nx/vitest` needs a configured `ciTargetName` on versions supporting atomization. Check the installed plugin's discovery options against the suite's include and exclude patterns. |

An aggregate target groups child tasks and may also combine their reports.
Verify the aggregate includes the expected files and preserves setup, fixture,
browser project, and reporting behavior. A cache entry for a child is useful
even when the suite remains selected by `nx affected`. If inference produces no
children, debug the plugin registration and discovery before editing CI or
hand-writing per-file commands. [Nx Atomizer](https://nx.dev/docs/kb/split-e2e-tasks)

In `nx.json`, set `ciTargetName` on the existing plugin entry. The same
option works with `@nx/jest/plugin` and `@nx/vitest` on supported versions.

```json
{ "plugin": "@nx/jest/plugin", "options": { "ciTargetName": "test-ci" } }
```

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

Once the split works, narrow each child's hash so unrelated changes don't
rerun it: see [cache-misses.md](cache-misses.md#narrow-a-split-tasks-hash).
