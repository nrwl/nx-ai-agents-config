// OpenCode (2.x) loads this plugin from git with
// `github:nrwl/nx-ai-agents-config#main::path:plugins/<name>` in its `plugins`
// config. OpenCode reads no plugin manifest, so this module registers the
// plugin's skills and MCP servers from the same files the other agents read.
// plugins/nx and plugins/nx-cloud carry identical copies of this file.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const plugin = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8'));

function unquote(value) {
  if (value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replaceAll("''", "'");
  }
  if (value.startsWith('"') && value.endsWith('"')) {
    return JSON.parse(value);
  }
  return value;
}

// Skill frontmatter holds only single-line `name` and `description`.
function frontmatter(content) {
  const block = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const fields = {};
  for (const line of block ? block[1].split(/\r?\n/) : []) {
    const field = line.match(/^(\w+):\s*(.*)$/);
    if (field) fields[field[1]] = unquote(field[2].trim());
  }
  return fields;
}

function skills() {
  const dir = join(root, 'skills');
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(dir, entry.name, 'SKILL.md'))
    .filter((path) => existsSync(path))
    .map((path) => {
      const content = readFileSync(path, 'utf8');
      const { name, description } = frontmatter(content);
      return { id: name, name, description, path, content };
    });
}

// Translates mcp.json (Agent Plugins format) into OpenCode's server config.
// NX_CLOUD_MCP_URL points the nx-cloud server at another Nx Cloud, as it does
// for Claude Code.
function mcpServers() {
  const { mcpServers = {} } = JSON.parse(
    readFileSync(join(root, 'mcp.json'), 'utf8')
  );
  return Object.entries(mcpServers).map(([server, config]) => {
    if (config.type === 'stdio') {
      return [
        server,
        { type: 'local', command: [config.command, ...(config.args ?? [])] },
      ];
    }
    const url =
      (server === 'nx-cloud' && process.env.NX_CLOUD_MCP_URL) || config.url;
    return [server, { type: 'remote', url }];
  });
}

export default {
  id: plugin.name,
  async setup(ctx) {
    await ctx.skill.transform((editor) => {
      for (const skill of skills()) editor.add(skill);
    });
    await ctx.mcp.transform((editor) => {
      for (const [server, config] of mcpServers()) editor.set(server, config);
    });
  },
};
