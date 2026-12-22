# Cache misses and broad inputs

Time spent on cache misses that could have been hits is the cheapest CI time to
save.

## Rank

From `task-stats` with `isCI=true`, summed per project and target over the
window:

- misses: `totalCount` × `cacheStatusRatio.cacheMiss`;
- miss time: misses × `averageDuration.cacheMissMs`;
- hit rate: `localCacheHit` + `remoteCacheHit`, weighted by `totalCount`.

Rank by miss time. A low hit rate on a fast task matters little.

`task-stats` covers only cache-enabled runs, but it doesn't say whether a
target is cacheable: a target that misses every time may simply be `cache:
false`. Check with `cacheable` on one of its task records, or in the checkout.

## Tell the causes apart

Read a few of its missed tasks with their `hash` from `batch/v0/run-tasks`
(`-f cacheStatus=cache-miss`), for runs of known branches:

- **Code changes:** on PR branches each hash misses once. Expected; a narrower
  input set or more granular projects are the only levers.
- **Misses on the default branch:** a busy default branch combines changes no
  PR built together, so new hashes there are normal. Look further when a
  target misses on commits that didn't touch it or its dependencies: an input
  that changes every run (a timestamp, a generated file, an environment
  variable, `runtime` inputs), outputs that are not declared, or inputs that
  are too broad (below).
- **Same hash missed several times:** the cache was not used. Causes include
  the same task started in parallel before either finished, artifacts that
  failed to upload or download, and different access tokens or hash scopes in
  one pipeline. `nx-cloud-cache-investigator` covers these.
- **Inputs too broad:** the target hashes far more than it reads, so unrelated
  changes invalidate it. Read the resolved inputs in the checkout:
  `targets.<target>.inputs` in `nx show project <name> --json`, and
  `namedInputs` in `nx.json`. Common signs: the `default` named input
  (`{projectRoot}/**/*`) on a target that doesn't need tests, docs or config;
  `^default` instead of `^production`; workspace-wide globs; and a shared file
  every project depends on (a root `tsconfig`, a lockfile, a large barrel
  package).

Compare the declared inputs in the checkout with the inputs the CI run
used. For Nx 24+, check the pipeline's Ultracache state using the
[Public API](https://nx.dev/docs/reference/nx-cloud/public-api).
Discover `cipes/{cipeId}/ultracache` with `nx-cloud api --describe` and
filter by `taskId` where supported. Match the task to an actual execution.
A pipeline can have a learned config for a task it never ran.

- With `PINNED`, inspect that task's learned inputs, using the merged
  config when several sources contributed. Follow the returned asset
  links. Compare the paths and globs with the files that changed.
- `DISABLED` means the pipeline used declared inputs. `NOT_PINNED` means
  the pipeline hasn't read configs. An unavailable endpoint leaves the
  state unknown. Check the task's Report tab for recorded file reads.

Workers learn file inputs. Subsequent CI runs can use those recordings
on other machines too. Broad declared file inputs matter most locally and
before the first recording. Check environment and runtime inputs in
either case. Verify a suspected cause before narrowing inputs.
[Ultracache](https://nx.dev/docs/features/ci-features/remote-cache#ultracache)

## Suggest

Name the target, its hit rate and miss hours, the cause and how sure you are,
and the smallest change: a `production` named input, an excluded glob, a
declared output, or dropping a volatile input.

## Narrow a split task's hash

Apply this to [eligible split suites](atomization.md#decide-whether-to-split).
Keep grouped unit tests on their normal project inputs. A suite can have
one task per file and still rerun every file on a one-feature change.
Inspect each child before changing its inputs.

- **Can Nx replay the result?** Inspect the resolved child with
  `nx show project <project> --json`. Keep inferred `cache: true`.
  Check that CI uses the cache and that outputs such as coverage and
  test reports are captured separately for each file. Resolve unexpected
  `cache: false`, output collisions or cache bypasses at their source.
  Preserve intentional exclusions and explain them.
- **What invalidates the result?** Audit every spec before narrowing an
  atomized E2E suite. Read the spec, fixtures and setup. Trace each route
  and flow through the app to the feature and service libraries that
  implement it, including shared code the spec relies on. Use the Nx
  project names for those libraries in an `@nx-depends-on` directive on
  its own line before the first code in the file.

```ts
// @nx-depends-on: checkout, payments
```

Nx includes the listed projects' transitive dependencies. This example
fits a checkout test that also exercises payments. A search test in the
same suite could list just `search`. Keep the app project out of a scoped
spec's cache key. Derive each list from that spec's audit.

Playwright, Cypress e2e and Jest support the directive from Nx 24, Vitest
from 24.1. Check the installed plugin. Cypress component tests and Gradle
don't use this directive. For unsupported runners keep the child's normal
inputs. Keep whole-app smoke tests and files with uncertain coverage broad.
Name those exceptions and explain why they need broader inputs.

For Nx-managed servers, verify that the app's serve target is continuous and
that the child's resolved `dependsOn` entry keeps `waitFor: "ready"` and
sets `inputs: false`. Playwright and Cypress infer the latter when Nx manages
the server and the spec has the directive. Preserve inferred `inputs` and
`dependsOn` with `"..."` in target defaults that extend them. Set
`inputs: false` on any explicit dependency on that app server for the
scoped child.

Check whether the test depends on app-owned shell code, route wiring,
shared providers, styles or assets that the listed libraries do not cover.
Keep broad inputs when excluding the app would omit required files. If
the spec needs environment, runtime or external dependency inputs from
the server, declare them on the child alongside its inferred inputs.
Keep required build and setup dependencies so the child can run alone on
a retry.

### Verify a split task

For each scoped spec, check a source file from every exercised library,
an unrelated library and the app project. Use the exact child name from
the resolved project.

```sh
nx show target inputs shop-e2e:e2e-ci--src/checkout.spec.ts --check \
  libs/checkout/src/index.ts libs/payments/src/index.ts \
  libs/search/src/index.ts apps/shop/src/main.ts
```

Expect checkout and payments to be included and search and the app file
to be excluded. Nx can exit 1 when a file is excluded, so read the
per-file output. If the app is still included, check transitive project
dependencies, broad inputs, and every server dependency edge. If a
required input is absent, correct the dependency list or restore broad
inputs before relying on the cache.

Warm the cache by running a representative child directly and repeating
the run to confirm a hit. With caching enabled, run the same child after
three independent edits and restore the baseline between checks. An
unrelated library edit and an app-only edit should each hit the cache.
An edit to an exercised library should rerun the spec. Run the child
directly so an `nx affected` skip cannot be mistaken for a cache hit.
Without an Ultracache recording, edits inside the E2E project can still
invalidate sibling specs. Use an unrelated feature library for the probe.
Report explicitly that app-only changes reuse the cached E2E result for
scoped specs when other inputs are unchanged. On a real pipeline, confirm
which children ran and which were restored.
[Skip unaffected split e2e tests](https://nx.dev/docs/kb/skip-unaffected-e2e-tests)
