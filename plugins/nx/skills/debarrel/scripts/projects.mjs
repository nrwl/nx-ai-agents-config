import { readFileSync } from 'node:fs';
import path from 'node:path';

// Read project metadata without executing a workspace's plugins during a
// preview. A resolved Nx graph can supply targets inferred by those plugins.
export function projects(ts, root, configs, graphFile) {
  const roots = new Set([root]),
    built = new Set(),
    resolved = new Set();
  let inferred = false;
  function add(dir, config) {
    roots.add(dir);
    if (
      config?.targets?.build ||
      config?.architect?.build ||
      config?.scripts?.build ||
      config?.nx?.targets?.build ||
      config?.main ||
      config?.module ||
      config?.types ||
      config?.typings ||
      config?.exports !== undefined
    )
      built.add(dir);
  }
  for (const file of configs) {
    const name = path.basename(file);
    const dir = path.dirname(file);
    if (name === 'ng-package.json') {
      roots.add(dir);
      built.add(dir);
      continue;
    }
    if (
      ![
        'project.json',
        'package.json',
        'workspace.json',
        'angular.json',
        'nx.json',
      ].includes(name)
    )
      continue;
    const { config, error } = ts.readConfigFile(file, ts.sys.readFile);
    if (error) throw new Error('Cannot verify project boundaries in ' + file);
    if (name === 'project.json' || name === 'package.json') {
      add(dir, config);
      if (name === 'package.json' && dir !== root && config.name)
        built.add(dir);
    } else if (name === 'nx.json') inferred ||= !!config.plugins?.length;
    else {
      for (const project of Object.values(config.projects ?? {}))
        if (typeof project?.root === 'string')
          add(path.resolve(dir, project.root), project);
    }
  }
  if (graphFile) {
    const nodes = JSON.parse(readFileSync(graphFile, 'utf8')).graph?.nodes;
    if (!nodes)
      throw new Error('Expected JSON from nx graph --file=<file.json>');
    for (const { data } of Object.values(nodes)) {
      const dir = path.resolve(root, data.root);
      resolved.add(dir);
      add(dir, data);
    }
  }
  const owners = new Map();
  function owner(file) {
    const dir = path.dirname(file);
    if (roots.has(dir)) return dir;
    if (!owners.has(dir)) owners.set(dir, owner(dir));
    return owners.get(dir);
  }
  function protectedProject(dir) {
    return built.has(dir) || (inferred && !resolved.has(dir));
  }
  return { owner, protectedProject, isProjectRoot: (dir) => roots.has(dir) };
}
