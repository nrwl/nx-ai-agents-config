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

Add `--json` to capture changes, reasons for skipped imports and the barrel paths. The skip count covers recognized candidates. Dynamic imports, CommonJS calls and unresolved paths can remain without appearing in that count.

## Imports into libraries

Review both application and library consumers. Follow each symbol through named, renamed, default, type-only and star re-exports to the defining file. For example, given `import { Button, type Size } from '@org/ui'`, a direct result might be

```ts
import { Button } from '@org/ui/lib/button';
import type { Size } from '@org/ui/lib/size';
```

The script checks existing subpaths first. When only a workspace entry alias exists, it can add a scoped TypeScript mapping such as `"@org/ui/*": ["./libs/ui/src/*"]` to the config that defines the original alias. This makes the library's source subpaths available to all consumers of that config. Each new import selects a specific file. The original alias and package manifests stay intact.

Review the proposed `mappings` even for a scoped run. Check that bundlers, test runners and alternate build configs support them. TypeScript paths alone do not change how Node resolves emitted imports. If the script reports that another import would resolve differently, preserve that secondary entry point with an explicit mapping before retrying. For packages with restricted exports, use a verified public subpath or report the remaining barrel.

## Apply

For a requested migration, rerun the reviewed command with `--write` in place of `--dry-run`. Keep unrelated edits intact. For an assessment, report the preview alone.

Inspect skipped cases, including namespace imports, comments inside imports and type-only re-exports consumed from JavaScript. The script protects modules referenced by literal mock calls it resolves across the workspace, including Jest, Vitest and Node's `mock.module`. Check for computed mock paths and custom test resolvers. Keep public package imports when their exports do not expose the defining files.

Check re-exported siblings for registration, CSS, polyfills and other import-time effects. Use `--assume-side-effect-free` only for a reviewed scope where bypassing these modules preserves behavior.

## Remove obsolete barrels

Preserve entry points consumed by other packages, generated code or build tooling. Check package exports, tsconfig paths, Nx targets, dynamic references and consumers outside the repository. For confirmed private forwarding files, repeat `--remove` for each file. Preview the planned rewrites and deletions together.

```sh
node "$skill_dir/scripts/debarrel.mjs" --remove libs/shop/src/internal/index.ts
```

A blocked removal prevents writes. Inspect the reported references before proceeding. Manually check computed paths, glob imports, bundler-only aliases and external consumers that static resolution can miss. Once verified, add `--write` to apply the imports and removals together.

## Verify

Review the diff, run the affected Nx lint, typecheck, build and test targets that exist, and repeat the preview without removal flags. Check project dependencies in the Nx graph. For a representative consumer, inspect the bundler's input list or TypeScript's file list with the consumer as the entry point. Confirm that it includes the defining files and their dependencies and excludes unused siblings. A smaller output bundle alone cannot establish which sources the build read.

Report changed imports, source files, new mappings, barrels removed or retained, skipped cases and verification results. Distinguish file counts from measured compute savings.
