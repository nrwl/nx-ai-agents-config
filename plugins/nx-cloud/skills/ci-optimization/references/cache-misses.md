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

The Data API does not expose which files went into a hash, so an inputs finding
comes from the checkout. Say so, and propose the narrower inputs as a change to
verify, not as proof.

With Ultracache on (Nx 24 or later, tasks on Nx Cloud Workers), CI hashes a
recorded task from the files it actually read, so broad declared file inputs
stop causing misses once the task has a recording. A task's **Report** tab in
Nx Cloud shows the files it read. File-input findings then matter mainly for
runs outside Workers and tasks without a recording; environment, runtime and
volatile inputs matter either way.
[Ultracache](https://nx.dev/docs/features/ci-features/remote-cache#ultracache)

## Suggest

Name the target, its hit rate and miss hours, the cause and how sure you are,
and the smallest change: a `production` named input, an excluded glob, a
declared output, or dropping a volatile input.

## Narrow a split task's hash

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
