<!-- nx configuration start-->
<!-- Leave the start & end comments to automatically receive updates. -->

# General Guidelines for working with Nx

- When running tasks (for example build, lint, test, e2e, etc.), always prefer running the task through `nx` (i.e. `nx run`, `nx run-many`, `nx affected`) instead of using the underlying tooling directly
- You have access to the Nx MCP server and its tools, use them to help the user
- When answering questions about the repository, use the `nx_workspace` tool first to gain an understanding of the workspace architecture where applicable.
- When working in individual projects, use the `nx_project_details` mcp tool to analyze and understand the specific project structure and dependencies
- For questions around nx configuration, best practices or if you're unsure, use the `nx_docs` tool to get relevant, up-to-date docs. Always use this instead of assuming things about nx configuration
- If the user needs help with an Nx configuration or project graph error, use the `nx_workspace` tool to get any errors

<!-- nx configuration end-->

# This repository

It publishes Nx's plugins for coding agents. There are two kinds of content, and only the first is where new work goes.

## `plugins/`: the source of truth

`plugins/nx` and `plugins/nx-cloud` are installed by Claude Code, Codex and Cursor exactly as they are in git. There is no build step; edit the files directly.

- `skills/<name>/SKILL.md`: the skills. Frontmatter has only `name` and `description`.
- `plugin.json` + `mcp.json`: the [Agent Plugins](https://agent-plugins.org) manifest and MCP config, read by Codex and Cursor
- `.claude-plugin/plugin.json` + `.mcp.json`: the same for Claude Code, which uses its own formats (`type: "http"` instead of `"streamable-http"`)
- Manifests carry no `version`, so installs follow the latest commit of the ref they come from

Marketplaces, both named `nx-plugins`:

- `.agents/plugins/marketplace.json` (Codex), with relative sources
- `plugins/.claude-plugin/marketplace.json` (Claude Code). Claude Code only reads the root `.claude-plugin/marketplace.json` of a git repository, which serves the legacy id below. So it is added by its raw URL, both in workspace settings (a `url` source) and with `claude plugin marketplace add`, and its entries point at `plugins/<name>` on `main` with `git-subdir` sources. Don't declare it as a `github` source with `path`: Claude Code then still reads the root marketplace.

`tests/plugins.test.mjs` keeps the manifests, MCP configs and marketplaces in agreement.

Skills must work in every agent: no per-agent templating, no `$ARGUMENTS` or `` !`cmd` `` placeholders, no custom subagents, and no agent-specific tool names. Describe what to do, not how the agent should split up the work. Refer to tools by name and server ("the `ci_information` tool of the nx MCP server"), never in one agent's format (`mcp__nx-mcp__ci_information`).

The nx-cloud skills reach Nx Cloud through `npx nx-cloud` and the hosted Nx Cloud MCP server. monitor-ci relies on `pipeline wait`, `pipeline get`, `pipeline logs` and `pipeline fix`, which are part of the default `nx-cloud` CLI; on older or self-hosted clients that report `Unknown Command "pipeline"`, the skills prefix them with `NX_CLOUD_EXPERIMENTAL_CLI=true`. Check command names and flags against the client bundle production serves (`curl -s 'https://cloud.nx.app/nx-cloud/client/verify?shellVersion=5'` names its version, a tag in nrwl/ocean), not only against ocean's main branch.

The Nx Cloud MCP server's URL can be overridden per agent (see the README). Claude Code's `.mcp.json` reads it from `${NX_CLOUD_MCP_URL:-<default>}`. `mcp.json` must hold a literal URL: Codex does not expand variables, and it drops a server whose URL fails to parse without saying so. Keep the default the same in both files, and keep the server name `nx-cloud`, which Codex users override in `config.toml`.

Codex starts plugin MCP servers in the plugin's cache directory, without MCP roots or any hint of the workspace, so the nx MCP server only finds the workspace when the workspace's `.codex/config.toml` declares `[mcp_servers.nx-mcp]`, which overrides the plugin's server of the same name. Keep the server name `nx-mcp`.

## Legacy marketplaces

Workspaces set up by Nx versions before the plugins enable `nx@nx-claude-plugins`, which Claude Code resolves from the root `.claude-plugin/marketplace.json`, and Cursor installs from the root `.cursor-plugin/marketplace.json`. The Claude Code one lists one plugin, `nx`, with the source `./plugins/nx`, so the old id serves the same plugin as `nx@nx-plugins`. The Cursor one lists both plugins from `plugins/`. Keep their paths and names; `tests/plugins.test.mjs` checks them.
