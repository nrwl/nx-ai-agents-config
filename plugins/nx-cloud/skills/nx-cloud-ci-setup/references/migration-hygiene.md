# Migration hygiene

## Preserve the task contract

Use the supported `nx init` flow appropriate for the workspace and keep
the package manager and existing tool commands. In a Turborepo move,
compare the generated `nx.json` against the root and per-package Turbo
configs before removing them. Pay particular attention to package-specific
overrides, persistent tasks, dependency order, environment inputs,
uncached commands, and output paths. Some settings require translation,
such as representing a persistent dev server with `continuous: true`
where supported or explicitly hashing an environment variable that
changes build output.

Check root scripts, CI, and package scripts for remaining Turbo callers.
Compare resolved representative Nx targets with their prior behavior
before removing old entry points. Run a small change through the usual
checks to see whether affected detection selects the intended projects.
[Adding Nx to a monorepo](https://nx.dev/docs/kb/adding-to-monorepo),
[Migrating from Turborepo](https://nx.dev/docs/kb/from-turborepo)

## Use inference where it fits

Start from the tool config the repo already runs. Choose plugins that
support the installed tool and Nx versions. Use supported setup or
conversion generators where they fit, review the diff, and inspect the
resolved targets. Compare executors or commands, arguments, working
directories, inputs, outputs, and dependencies before removing a
manual target. Look for an existing target with the same name changing
the effective configuration. Scope the plugin with supported
`include` or `exclude` patterns if only part of the workspace is ready.
[Migrate to inferred tasks](https://nx.dev/docs/kb/convert-to-inferred)

## Diagnose TypeScript inference at the source

Use `nx add @nx/js` for the supported setup, checking that the resulting
`@nx/js` and `nx` versions match and that `@nx/js/typescript` is registered
where intended. Check the project root and tsconfig files, workspace
package links, plugin scope, and which tool already owns the build
target. The TypeScript plugin infers typecheck and eligible TypeScript
build tasks based on the tsconfig layout and plugin options. A bundler
can own the build while TypeScript supplies typechecking. Confirm the
behavior for the version in use.

If the repo uses TypeScript project references and the plugin's sync
generator, inspect the changes from `nx sync` and use `nx sync:check`
where supported. Then exercise the resolved typecheck and build. A
placeholder tsconfig, duplicate script, or skipped reference check can
make the graph look right while CI misses work. When full inference
would require reorganizing the workspace, keep a clearly configured
working target and propose the larger migration separately.
[Nx with TypeScript](https://nx.dev/docs/technologies/typescript/introduction)
