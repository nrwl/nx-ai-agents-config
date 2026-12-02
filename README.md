<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/nx-logo-light.svg">
    <img src="assets/nx-logo.svg" alt="Nx Logo" width="140">
  </picture>
</p>

<h1 align="center">Nx AI Agent Skills</h1>

<p align="center">
  The Nx and Nx Cloud plugins for coding agents: skills and MCP servers that make your agent effective in an <a href="https://nx.dev">Nx</a> workspace.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Claude_Code-555?logo=anthropic&logoColor=white&style=flat" alt="Claude Code">
  <img src="https://img.shields.io/badge/Codex-555?logo=openai&logoColor=white&style=flat" alt="Codex">
  <img src="https://img.shields.io/badge/Cursor-555?logo=cursor&logoColor=white&style=flat" alt="Cursor">
  <img src="https://img.shields.io/badge/OpenCode-555?logo=terminal&logoColor=white&style=flat" alt="OpenCode">
  <br>
  <img src="https://img.shields.io/github/license/nrwl/nx-ai-agents-config" alt="License">
</p>

<p align="center">
  <a href="#getting-started">Installation</a> ·
  <a href="#features">Features</a> ·
  <a href="#contributing">Contributing</a>
</p>

## Getting Started

Run this in your Nx workspace:

```sh
nx configure-ai-agents
```

It sets up the **nx** plugin (workspace skills and the nx MCP server) for Claude Code, Codex and OpenCode, and the **nx-cloud** plugin (CI monitoring, CI failure review, cache investigation, CI optimization, the Nx Cloud API and the hosted Nx Cloud MCP server) when the workspace is connected to Nx Cloud. It writes the workspace's agent config and, for Claude Code and Codex, installs the plugins for your user.

`nx-cloud agents` installs the nx-cloud plugin for your user, outside any workspace.

### Installing by hand

**Claude Code**: declare the marketplace and enable the plugins in the workspace's `.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "nx-plugins": {
      "source": {
        "source": "url",
        "url": "https://raw.githubusercontent.com/nrwl/nx-ai-agents-config/main/plugins/.claude-plugin/marketplace.json"
      }
    }
  },
  "enabledPlugins": {
    "nx@nx-plugins": true,
    "nx-cloud@nx-plugins": true
  }
}
```

A committed settings file enables the plugins but doesn't install them, so each person also installs them once:

```sh
claude plugin marketplace add https://raw.githubusercontent.com/nrwl/nx-ai-agents-config/main/plugins/.claude-plugin/marketplace.json
claude plugin install nx@nx-plugins --scope user
claude plugin install nx-cloud@nx-plugins --scope user
```

If the workspace still enables `nx@nx-claude-plugins`, the plugin older Nx versions installed, set it to `false`: both are named `nx`.

**Codex**: add the marketplace once, then install the plugins:

```sh
codex plugin marketplace add nrwl/nx-ai-agents-config
codex plugin add nx@nx-plugins
codex plugin add nx-cloud@nx-plugins
```

In the workspace's `.codex/config.toml`, enable them and declare the nx MCP server. Codex starts plugin MCP servers outside the workspace, and this entry replaces the plugin's copy:

```toml
[plugins."nx@nx-plugins"]
enabled = true

[plugins."nx-cloud@nx-plugins"]
enabled = true

[mcp_servers.nx-mcp]
command = "npx"
args = ["nx", "mcp"]
```

**OpenCode** (2.x): enable them in the workspace's `opencode.jsonc`. OpenCode installs them from git for everyone who opens the workspace:

```jsonc
{
  "plugins": [
    "github:nrwl/nx-ai-agents-config#main::path:plugins/nx",
    "github:nrwl/nx-ai-agents-config#main::path:plugins/nx-cloud"
  ]
}
```

**Cursor**: add this repository as a plugin marketplace, then install the plugins from Cursor's marketplace panel: `cursor-agent plugin marketplace add https://github.com/nrwl/nx-ai-agents-config`. A team admin can import it as a team marketplace instead. To try a checkout, run `cursor-agent --plugin-dir <checkout>/plugins/nx --plugin-dir <checkout>/plugins/nx-cloud`.

**Any agent**: `npx skills add nrwl/nx-ai-agents-config` installs the skills alone.

### Pointing the Nx Cloud MCP server at another host

The nx-cloud plugin connects to `https://cloud.nx.app/nx-cloud/mcp`. To use another Nx Cloud host, such as a single-tenant instance or a local server, give the agent that host's `/nx-cloud/mcp` URL:

- **Claude Code**: set `NX_CLOUD_MCP_URL`, for example to `https://snapshot.nx.app/nx-cloud/mcp`. Put it under `env` in `~/.claude/settings.json` (every project), the workspace's `.claude/settings.json` (everyone in the workspace) or `.claude/settings.local.json` (you, in this workspace), or export it in the shell that starts Claude Code. Declaring another server named `nx-cloud` does not work: Claude Code runs it next to the plugin's server instead of replacing it.
- **Codex**: declare a server with the plugin's name. It replaces the plugin's server. `codex mcp add nx-cloud --url https://snapshot.nx.app/nx-cloud/mcp` adds it to `~/.codex/config.toml`; for one workspace, add it to the workspace's `.codex/config.toml`, which Codex reads once the project is trusted:

  ```toml
  [mcp_servers.nx-cloud]
  url = "https://snapshot.nx.app/nx-cloud/mcp"
  ```

- **OpenCode**: set `NX_CLOUD_MCP_URL` in the environment OpenCode starts in.
- **Cursor**: change the URL in `plugins/nx-cloud/mcp.json` of the checkout you load the plugin from.

The server signs you in with OAuth for each host, so authenticate again after switching.

## Features

https://github.com/user-attachments/assets/edd45819-e955-4ba7-adba-8255f4174da6

Nx AI agent skills teach your coding assistant how to work effectively in your monorepo. Key capabilities:

- **CI Monitoring & Self-Healing**: Watches CI pipelines, detects failures, and applies fixes automatically
- **Workspace Understanding**: Agents explore your project graph, dependencies, and conventions before acting
- **Intelligent Code Generation**: Scaffolds new code following your workspace's existing patterns, tags, and tooling
- **Monorepo-Aware Skills**: A series of skills that help your agent navigate, build, and operate more efficiently in monorepo setups
- **Multi-Agent Support**: Works across Claude Code, Codex, Cursor, and OpenCode

Read more on the [Nx blog](https://nx.dev/blog/nx-ai-agent-skills).

## Learn More

- **[nx-mcp](https://www.npmjs.com/package/nx-mcp)** - The Nx MCP server that powers AI agent integrations
- **[Nx Console](https://github.com/nrwl/nx-console)** - The repository where nx-mcp and these configurations are maintained
- **[Teach Your AI Agent How to Work in a Monorepo](https://nx.dev/blog/nx-ai-agent-skills)** - Intro blog post for this project
- **[Why We Deleted (Most of) Our MCP Tools](https://nx.dev/blog/why-we-deleted-most-of-our-mcp-tools)** - Why skills over MCP tools
- **[Introducing Self-Healing CI](https://nx.dev/blog/nx-self-healing-ci)** - AI agents that automatically fix CI failures
- **[Autonomous Agents at Scale](https://nx.dev/blog/ai-agents-and-continuity)** - How monorepo architecture enables autonomous AI agents

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md).
