import { link } from './imports.mjs';
import { Minimatch } from './workspace.mjs';

const compiled = new Map();
function matcher(patterns) {
  const key = patterns.join('\n');
  if (!compiled.has(key)) {
    const globs = (negative) =>
      patterns
        .filter((p) => p.startsWith('!') === negative)
        .map((p) => new Minimatch(p.replace(/^!/, ''), { dot: true }));
    const include = globs(false);
    const exclude = globs(true);
    compiled.set(
      key,
      (file) =>
        include.some((r) => r.match(file)) &&
        !exclude.some((r) => r.match(file))
    );
  }
  return compiled.get(key);
}

function inputs(values, named) {
  const local = [],
    shared = [],
    dependencies = [];
  const seen = new Set();
  function expand(value) {
    const p = typeof value === 'string' ? value : value.input ?? value.fileset;
    if (!p) return;
    if (p.startsWith('^') || value.dependencies) {
      dependencies.push(p.replace(/^\^/, ''));
    } else if (Array.isArray(named[p])) {
      if (seen.has(p)) return;
      seen.add(p);
      named[p].forEach(expand);
    } else if (p.includes('{projectRoot}/'))
      local.push(p.replace('{projectRoot}/', ''));
    else if (p.includes('{workspaceRoot}/'))
      shared.push(p.replace('{workspaceRoot}/', ''));
  }
  values.forEach(expand);
  return { local: matcher(local), shared: matcher(shared), dependencies };
}

// Match only explicitly requested exclusions. Target names can contain slashes in shard IDs.
export function ignoreMatcher(patterns = []) {
  const compiled = patterns.map(
    (pattern) =>
      new Minimatch(pattern, { dot: true, nonegate: true, nocomment: true })
  );
  return (value) => compiled.some((pattern) => pattern.match(value));
}

// Both modes use Nx's project membership, current cacheable tasks and input globs.
export function workspace({ graph, tasks }, named = {}, fileMap, ignore = {}) {
  if (!graph?.nodes || !tasks?.tasks || !fileMap?.projectFileMap)
    throw new Error(
      'Expected Nx run-many --graph JSON and a corresponding Nx file map'
    );
  const roots = new Map(),
    projects = new Map(),
    targets = new Map();
  const byShared = new Map(),
    dependencyInputs = new Map();
  const reverse = new Map(),
    implicit = new Map();
  const metadata = new Map(),
    fileDependencies = new Map();
  for (const { name, type, data } of Object.values(graph.nodes)) {
    const root = data.root || '.';
    const isLibrary =
      root !== '.' && (data.projectType === 'library' || type === 'lib');
    const names = {
      default: ['{projectRoot}/**/*'],
      production: ['default'],
      ...named,
      ...data.namedInputs,
    };
    roots.set(root, name);
    projects.set(name, { root, isLibrary, tasks: [], named: names });
    const production = inputs(['production'], names).local;
    for (const { file, deps } of fileMap.projectFileMap[name] ?? []) {
      const relative = root === '.' ? file : file.slice(root.length + 1);
      const prod =
        production(relative) &&
        !/(^|\/)(__tests__|__fixtures__|testdata|src\/test|e2e|\.storybook)\/|_test\.go$|\.(test|spec|stories)\./.test(
          relative
        );
      metadata.set(file, { project: name, relative, prod });
      for (const dep of deps ?? []) {
        // FileDataDependency is target, [target,type] or [source,target,type].
        const target = typeof dep === 'string' ? dep : dep.at(-2);
        if (target !== name && graph.nodes[target])
          link(fileDependencies, file, target);
      }
    }
  }
  if (!metadata.size)
    throw new Error(
      'The file map contains no files for this Nx graph. Regenerate the graph.'
    );
  const ignoreProject = ignoreMatcher(ignore.projects);
  const ignoreTarget = ignoreMatcher(ignore.targets);
  const ignoredProjects = new Set([...projects.keys()].filter(ignoreProject));
  for (const task of Object.values(tasks.tasks)) {
    const { project, target } = task.target;
    const config = graph.nodes[project].data.targets[target];
    if (!(task.cache ?? config.cache) || config.executor === 'nx:noop')
      continue;
    if (
      ignoredProjects.has(project) ||
      ignoreTarget(target) ||
      ignoreTarget(target.split('--')[0])
    )
      continue;
    const p = projects.get(project);
    const { local, shared, dependencies } = inputs(
      config.inputs ?? ['default', '^default'],
      p.named
    );
    // Reuse the same matcher for tasks hashing the same dependency inputs.
    const key = JSON.stringify(dependencies);
    if (dependencies.length && !dependencyInputs.has(key)) {
      dependencyInputs.set(key, {
        id: dependencyInputs.size,
        dependencies,
        matchers: new Map(),
      });
    }
    p.tasks.push({ id: task.id, local, group: dependencyInputs.get(key)?.id });
    targets.set(task.id, target.split('--')[0]);
    link(byShared, shared, task.id);
  }
  for (const [name, edges] of Object.entries(graph.dependencies ?? {})) {
    for (const { target, type } of edges) {
      if (!projects.has(target) || !projects.has(name)) continue;
      if (ignoredProjects.has(name) || ignoredProjects.has(target)) continue;
      link(reverse, target, name);
      if (type === 'implicit') link(implicit, target, name);
    }
  }
  const closures = new Map();
  function consumers(project) {
    if (!closures.has(project)) {
      const reached = new Set([project]);
      for (const p of reached)
        for (const consumer of reverse.get(p) ?? []) reached.add(consumer);
      reached.delete(project);
      closures.set(project, reached);
    }
    return closures.get(project);
  }
  function groupsFor({ project, relative }) {
    const groups = new Set();
    for (const { id, dependencies, matchers } of dependencyInputs.values()) {
      if (!matchers.has(project)) {
        const named = projects.get(project).named;
        matchers.set(
          project,
          dependencies.map((d) => inputs([d], named).local)
        );
      }
      if (matchers.get(project).some((matches) => matches(relative)))
        groups.add(id);
    }
    return groups;
  }
  function sharedTasks(changed) {
    const hits = new Set();
    for (const [matches, ids] of byShared) {
      if (
        changed.some(
          (f) =>
            matches(f) || ['nx.json', '.gitignore', '.nxignore'].includes(f)
        )
      )
        for (const id of ids) hits.add(id);
    }
    return hits;
  }
  return {
    roots,
    projects,
    targets,
    implicit,
    consumers,
    fileDependencies,
    groupsFor,
    sharedTasks,
    ignoredProjects,
    info: (file) => metadata.get(file),
    owner: (file) => metadata.get(file)?.project,
  };
}
