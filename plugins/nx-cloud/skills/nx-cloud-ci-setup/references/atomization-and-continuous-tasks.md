# Atomization and continuous tasks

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

## Narrow a split task's hash safely

Look at the resolved child target and graph before touching a parent's
`dependsOn`. The aggregate can depend on all its children. The children
can separately depend on the app server, a build or a setup task.
A generic target default can also add work at either level. Remove a
redundant edge only after proving the child can run independently from a
clean checkout, including retries. Leaving a required edge solely on
the aggregate can break direct execution of the child.

For Nx 24 and later, the documented per-file directives offer narrower
hashes on supported plugins:

- `// @nx-depends-on: checkout, payments` scopes the relevant project
  inputs to the listed Nx projects and their dependencies. Use this for
  well-bounded tests with known dependencies in Playwright, Cypress e2e,
  Jest, or Vitest (Nx 24.1+). Include any app shell, backend or shared projects the test
  exercises. For Nx-managed servers it also excludes server inputs.
- `// @nx-ignore-server-inputs` omits server inputs for Playwright and
  Cypress e2e with an Nx-managed server. Use it with Ultracache only
  when the test runner's recorded reads and any explicit inputs cover
  the app code and resources actually exercised. A browser visit by
  itself doesn't make app code visible to the test process. Bare
  imports of feature modules can bring that code into the recording.
  Where coverage is uncertain, keep broader inputs. These directives
  leave the server scheduling dependency in place.

Vitest supports `@nx-depends-on` from Nx 24.1 and does not support
`@nx-ignore-server-inputs`. Check the installed plugin version before
using directives or assuming it can skip parent prerequisites. Keep a
cross-app smoke test broad when it relies on the whole application.
[Skip unaffected split e2e tests](https://nx.dev/docs/kb/skip-unaffected-e2e-tests)

For a continuous dependency, `inputs: false` keeps the scheduling edge
while excluding the server's declared inputs from the hash. Use it only
when the test's remaining inputs cover the behavior it exercises. For
example, a split target that depends on a continuous `shop:serve` can
use this `dependsOn` entry. [Inputs of continuous dependencies](https://nx.dev/docs/reference/inputs#inputs-of-continuous-dependencies)

```json
{ "target": "serve", "projects": "shop", "inputs": false }
```

Use `nx show target inputs <project>:<split-target> --check <relevant-file> <unrelated-file>`
where supported, and inspect Ultracache's recorded inputs in Nx Cloud after
a real CI run. Declared inputs apply before a recording exists. Keep
any relevant environment variables, runtime inputs, and dependencies
that would otherwise be lost when server inputs are omitted. Inspect
overrides for inadvertently replaced inferred inputs. Where the
installed version supports the `"..."` spread token, use it when the
intent is to extend the inferred array. Confirm both a cache hit on an
unrelated edit and a miss on a relevant edit.
[Nx inputs reference](https://nx.dev/docs/reference/inputs)

## Size the worker pool for remaining work

In `.nx/pipelines/ci.yaml`, select the worker template with `workers: pr`
on the job. Set all three sizes and include the targets that account for
the job's distributed commands in `stop-after`. See [workers](workers.md)
for how Nx Cloud picks a size and when workers stop.

```yaml
worker-templates:
  pr:
    small: 2 linux-medium-js
    medium: 4 linux-medium-js
    large: 8 linux-medium-js
    stop-after: [test-ci, e2e-ci]
```
