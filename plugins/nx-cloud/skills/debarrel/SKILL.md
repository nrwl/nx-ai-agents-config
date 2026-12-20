---
name: debarrel
description: Rewrite TypeScript and JavaScript imports across applications and libraries to bypass barrels such as index.ts and import only the defining files. Use when asked to debarrel a repository, replace Nx library entry point imports with direct paths, flatten re-export chains, or remove unused private barrels.
---

# Debarrel imports

Use the bundled [script](scripts/debarrel.mjs) in the target Git repository with Node 22+ and the workspace's TypeScript 5 installation. Set `skill_dir` to the absolute directory containing this file. Run from the Git root.

## Preview

```sh
node "$skill_dir/scripts/debarrel.mjs" --dry-run
```

Pass one or more workspace-relative files or directories to limit which importers change. Omit paths to scan tracked and non-ignored untracked sources. Use `--root /path/to/repo` when running from elsewhere and `--project tsconfig.app.json` if a build uses different aliases from the nearest tsconfig or jsconfig.

In an Nx workspace, include a fresh project graph so the script can see inferred build targets. Use the workspace's Nx installation and pass the same graph when applying the preview.

```sh
npx nx graph --file=.nx/debarrel-graph.json
node "$skill_dir/scripts/debarrel.mjs" --nx-graph .nx/debarrel-graph.json --dry-run
```

The script also reads project and package configuration. When Nx plugins can infer targets and the graph is unavailable, it conservatively keeps imports across uncertain project boundaries.

Add `--json` to capture changes, reasons for skipped imports and the barrel paths. The skip count covers recognized candidates. Dynamic imports, CommonJS calls and unresolved paths can remain without appearing in that count.

## Imports into libraries

Review both application and library consumers. Follow each symbol through named, renamed, default, type-only and star re-exports to the defining file. For example, given `import { Button, type Size } from '@org/ui'`, a direct result might be

```ts
import { Button } from '@org/ui/lib/button';
import type { Size } from '@org/ui/lib/size';
```

### Non-buildable workspace libraries

The script checks existing subpaths first. A `no verified public subpath` skip can also occur for a source-only package. Check the resolved Nx targets and package configuration to confirm the library has no build step and consumers use its source directly. If unsure, follow the buildable library safeguards below.

When a root-only `exports` map blocks a direct import in a non-buildable workspace library, you may edit the library's `package.json` as part of debarreling without separate approval. Preserve all existing exports and conditions. If the root uses shorthand, put its original value under `"."` unchanged. Add only the explicit subpaths needed by the imports, each pointing to its defining source file. For example, if `@org/ui` already exports `./src/index.ts`, the imports above need two more entries.

```json
{
  "exports": {
    ".": "./src/index.ts",
    "./lib/button": "./src/lib/button.ts",
    "./lib/size": "./src/lib/size.ts"
  }
}
```

Edit the manifest directly, then rerun the preview. Verify from the consumer that the root import still works and each new subpath resolves to the defining file. Keep only additions used by successful rewrites. For an assessment, report the proposed exports without editing the manifest.

When only a workspace entry alias exists, the script can add a scoped TypeScript mapping such as `"@org/ui/*": ["./libs/ui/src/*"]` to the config that defines the original alias. This makes the library's source subpaths available to all consumers of that config. Each new import selects a specific file. The original alias stays intact.

Review the proposed `mappings` even for a scoped run. Check that bundlers, test runners and alternate build configs support them. TypeScript paths alone do not change how Node resolves emitted imports. If the script reports that another import would resolve differently, preserve that secondary entry point with an explicit mapping before retrying.

### Buildable libraries

Keep package imports at the public entry point unless the source resolves to the defining file and an explicit package export resolves independently of TypeScript aliases. The script leaves the original import intact when it cannot verify both. It never adds a source wildcard for a buildable library. Imports inside the library and existing relative imports of explicit source files can still be rewritten.

Build the library before previewing if its exports point to generated files. Keep root-only packages, output-only manifests and unverified secondary entries intact. Do not generate new public exports to force a rewrite. Verify the consuming application against the compiled library, including its runtime and production build config.

## Apply

For a requested migration, rerun the reviewed command with `--write` in place of `--dry-run`. Keep unrelated edits intact. For an assessment, report the preview alone.

Inspect skipped cases, including namespace imports, comments inside imports and type-only re-exports consumed from JavaScript. The script protects modules referenced by literal mock calls it resolves across the workspace, including Jest, Vitest and Node's `mock.module`. Check for computed mock paths and custom test resolvers. For packages with restricted exports, keep the original import and report the remaining barrel if a verified public subpath is still unavailable.

Check re-exported siblings for registration, CSS, polyfills and other import-time effects. Use `--assume-side-effect-free` only for a reviewed scope where bypassing these modules preserves behavior.

## Remove obsolete barrels

Preserve entry points consumed by other packages, generated code or build tooling. Check package exports, tsconfig paths, Nx targets, dynamic references and consumers outside the repository. For confirmed private forwarding files, repeat `--remove` for each file. Preview the planned rewrites and deletions together.

```sh
node "$skill_dir/scripts/debarrel.mjs" --remove libs/shop/src/internal/index.ts
```

A blocked removal prevents writes. Inspect the reported references before proceeding. Manually check computed paths, glob imports, bundler-only aliases and external consumers that static resolution can miss. Once verified, add `--write` to apply the imports and removals together.

## Verify

Review the diff, run the affected Nx lint, typecheck, build and test targets that exist, and repeat the preview without removal flags. Check project dependencies in the Nx graph. For a representative consumer, inspect the bundler's input list or TypeScript's file list with the consumer as the entry point. Confirm that it includes the defining files and their dependencies and excludes unused siblings. A smaller output bundle alone cannot establish which sources the build read.

Report changed imports, source files, new subpath exports and mappings, barrels removed or retained, skipped cases and verification results. Distinguish file counts from measured compute savings.
