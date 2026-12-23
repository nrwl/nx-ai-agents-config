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

To use another Nx Cloud deployment, [point the MCP server at your host](#pointing-the-nx-cloud-mcp-server-at-another-host).

In Claude Code and Codex, installing `nx-cloud@nx-plugins` alone gives you `nx-cloud:debarrel`, `nx-cloud:ci-optimization`, and `nx-cloud:assess-ultracache-impact`.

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

To use another Nx Cloud deployment, set `NX_CLOUD_MCP_URL` to its MCP URL, for example `https://<your-company>.nx.app/nx-cloud/mcp`. The default is `https://cloud.nx.app/nx-cloud/mcp`.

- **Claude Code** reads the variable from `env` in `.claude/settings.json`. Commit the file to share it with your team.
- **OpenCode** reads the variable from the shell that starts it.
- **Codex** ignores the variable. Set `url` under `[mcp_servers.nx-cloud]` in `.codex/config.toml` to the full MCP URL.
- **Cursor** ignores the variable. Edit the URL in `plugins/nx-cloud/mcp.json` in your plugin checkout.

Sign in again after switching hosts.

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
