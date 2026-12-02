import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const rootDir = join(import.meta.dirname, '..');
const pluginsDir = join(rootDir, 'plugins');

const readJson = (path) =>
  JSON.parse(readFileSync(join(rootDir, path), 'utf-8'));

const pluginNames = readdirSync(pluginsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
  .map((entry) => entry.name)
  .sort();

function skillsOf(plugin) {
  const dir = join(pluginsDir, plugin, 'skills');
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({
      name: entry.name,
      dir: join(dir, entry.name),
      content: readFileSync(join(dir, entry.name, 'SKILL.md'), 'utf-8'),
    }));
}

function filesUnder(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

function frontmatter(content) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(content);
  if (!match) return null;
  return Object.fromEntries(
    match[1]
      .split('\n')
      .map((line) => /^([a-z-]+):\s*(.*)$/.exec(line))
      .filter(Boolean)
      .map(([, key, value]) => [key, value.replace(/^"(.*)"$/, '$1')])
  );
}

describe('plugins', () => {
  it('lists every plugin in both marketplaces', () => {
    const claude = readJson('plugins/.claude-plugin/marketplace.json');
    expect(claude.plugins.map((p) => [p.name, p.source]).sort()).toEqual(
      pluginNames.map((name) => [
        name,
        {
          source: 'git-subdir',
          url: 'https://github.com/nrwl/nx-ai-agents-config.git',
          path: `plugins/${name}`,
          ref: 'main',
        },
      ])
    );

    const codex = readJson('.agents/plugins/marketplace.json');
    expect(codex.name).toBe(claude.name);
    expect(codex.plugins.map((p) => [p.name, p.source.path]).sort()).toEqual(
      pluginNames.map((name) => [name, `./plugins/${name}`])
    );
  });

  describe.each(pluginNames)('%s', (plugin) => {
    const base = `plugins/${plugin}`;

    it('has matching Claude Code and Agent Plugins manifests', () => {
      const claude = readJson(`${base}/.claude-plugin/plugin.json`);
      const { $schema, ...portable } = readJson(`${base}/plugin.json`);
      expect($schema).toBe(
        'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json'
      );
      expect(portable).toEqual(claude);
      expect(claude.name).toBe(plugin);
      // Without a version, Claude Code installs track the commit.
      expect(claude.version).toBeUndefined();
    });

    it('declares the same MCP servers for Claude Code and Agent Plugins', () => {
      const claude = readJson(`${base}/.mcp.json`).mcpServers;
      const { $schema, mcpServers } = readJson(`${base}/mcp.json`);
      expect($schema).toBe(
        'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json'
      );
      const asClaude = Object.fromEntries(
        Object.entries(mcpServers).map(([name, server]) => [
          name,
          server.type === 'streamable-http'
            ? { ...server, type: 'http' }
            : server,
        ])
      );
      // Claude Code expands `${VAR:-default}`; Codex and Cursor take the
      // URL literally, so mcp.json carries the default on its own.
      const claudeDefaults = JSON.parse(
        JSON.stringify(claude).replace(/\$\{\w+:-([^}]*)\}/g, '$1')
      );
      expect(asClaude).toEqual(claudeDefaults);
      expect(JSON.stringify(mcpServers)).not.toContain('${');
    });

    it.each(skillsOf(plugin).map((skill) => [skill.name, skill]))(
      'skill %s has portable frontmatter',
      (name, skill) => {
        const meta = frontmatter(skill.content);
        expect(meta).not.toBeNull();
        expect(Object.keys(meta).sort()).toEqual(['description', 'name']);
        expect(meta.name).toBe(name);
        expect(meta.description.length).toBeGreaterThan(0);
      }
    );

    it('has no agent-specific templating or placeholders', () => {
      for (const file of filesUnder(join(rootDir, base, 'skills'))) {
        const content = readFileSync(file, 'utf-8');
        expect(content, file).not.toMatch(/\{%|\$ARGUMENTS|!`|mcp__/);
      }
    });
  });

  it('keeps the skills of the two plugins apart', () => {
    const names = pluginNames.flatMap((plugin) =>
      skillsOf(plugin).map((skill) => skill.name)
    );
    expect(new Set(names).size).toBe(names.length);
  });
});

// Workspaces set up by older Nx enable `nx@nx-claude-plugins` from the root
// marketplace, which serves the nx plugin from plugins/nx. Cursor installs from
// the root `.cursor-plugin` marketplace, which serves both plugins.
describe('legacy marketplaces', () => {
  it('.claude-plugin/marketplace.json serves plugins/nx as nx', () => {
    expect(readJson('.claude-plugin/marketplace.json').plugins).toEqual([
      expect.objectContaining({ name: 'nx', source: './plugins/nx' }),
    ]);
  });

  it('.cursor-plugin/marketplace.json serves every plugin', () => {
    expect(
      readJson('.cursor-plugin/marketplace.json')
        .plugins.map((p) => [p.name, p.source])
        .sort()
    ).toEqual(pluginNames.map((name) => [name, `./plugins/${name}`]));
  });

  it('keeps the nx-claude-plugins name', () => {
    expect(readJson('.claude-plugin/marketplace.json').name).toBe(
      'nx-claude-plugins'
    );
  });

  it('keeps the root free of a plugin of its own', () => {
    for (const path of [
      '.claude-plugin/plugin.json',
      '.cursor-plugin/plugin.json',
      'skills',
      'agents',
      '.mcp.json',
    ]) {
      expect(existsSync(join(rootDir, path))).toBe(false);
    }
  });
});
