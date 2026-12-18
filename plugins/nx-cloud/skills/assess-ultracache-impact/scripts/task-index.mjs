import { link, source } from './imports.mjs';

// Invert once. The import graph supplied by the source scanner points at consumers.
function invert(map) {
  const result = new Map();
  for (const [target, consumers] of map)
    for (const from of consumers) link(result, from, target);
  return result;
}

export function taskIndex(plan, ws, graph, files, changed, regular) {
  const imports = invert(graph.direct),
    fallback = invert(graph.fallback),
    implicit = invert(ws.implicit);
  const owned = new Map(),
    byProject = new Map(),
    broad = new Map(),
    fine = new Map(),
    outputs = new Map();
  const eligible = (f) =>
    !graph.barrels.has(f) && !ws.ignoredProjects.has(ws.owner(f));
  for (const f of files)
    if (ws.info(f) && eligible(f)) link(owned, ws.owner(f), f);
  for (const f of changed) {
    if (!eligible(f)) continue;
    for (const id of ws.sharedTasks([f])) {
      link(broad, f, id);
      if (regular.has(id)) link(fine, f, id);
    }
    if (ws.info(f)) link(byProject, ws.owner(f), f);
  }
  const parents = new Map();
  function dependencies(name) {
    if (!parents.has(name)) {
      const all = new Set([name]);
      for (const p of all)
        for (const { target } of plan.graph.dependencies[p] ?? [])
          if (ws.projects.has(target) && !ws.ignoredProjects.has(target))
            all.add(target);
      all.delete(name);
      parents.set(name, all);
    }
    return parents.get(name);
  }
  const groups = new Map();
  for (const [name, p] of ws.projects)
    for (const t of p.tasks) {
      const id = t.id;
      // Split tests also need a project baseline. Their file inputs are
      // traced separately from each spec in atomizedRuns.
      const trace = regular.has(id);
      const { target } = plan.tasks.tasks[id].target;
      const config = plan.graph.nodes[name].data.targets[target];
      for (const input of config.inputs ?? []) {
        // Without historical field values, treat any change to a selected JSON file as relevant.
        if (input.json) {
          const path = input.json
            .replace('{workspaceRoot}/', '')
            .replace('{projectRoot}/', p.root === '.' ? '' : p.root + '/');
          if (changed.has(path) && eligible(path)) {
            link(broad, path, id);
            if (trace) link(fine, path, id);
          }
        }
        if (trace && input.dependentTasksOutputFiles) {
          const upstream = new Set([id]);
          for (const task of upstream) {
            for (const entry of plan.tasks.dependencies[task] ?? []) {
              const dep = entry.id ?? entry;
              if (regular.has(dep)) link(outputs, dep, id);
              if (input.transitive) upstream.add(dep);
            }
          }
        }
      }
      const reached = new Set();
      for (const f of (trace ? owned : byProject).get(name) ?? []) {
        if (!t.local(ws.info(f).relative)) continue;
        if (changed.has(f)) {
          link(broad, f, id);
          if (trace) link(fine, f, id);
        }
        if (trace && t.group != null) reached.add(f);
      }
      if (t.group == null) continue;
      // Traverse from the task's own inputs. Unresolved project edges stay coarse.
      const coarse = new Set(trace ? implicit.get(name) : []);
      for (const f of reached) {
        for (const dep of imports.get(f) ?? []) reached.add(dep);
        for (const dep of fallback.get(f) ?? []) coarse.add(dep);
        for (const dep of implicit.get(ws.owner(f)) ?? []) coarse.add(dep);
      }
      for (const dep of coarse)
        for (const d of dependencies(dep)) coarse.add(d);
      for (const dep of dependencies(name))
        for (const f of byProject.get(dep) ?? []) {
          if (!groups.has(f)) groups.set(f, ws.groupsFor(ws.info(f)));
          if (!groups.get(f).has(t.group)) continue;
          link(broad, f, id);
          if (
            trace &&
            (coarse.has(dep) ||
              reached.has(f) ||
              (!source.test(f) && !graph.direct.has(f)))
          )
            link(fine, f, id);
        }
    }
  return function replay(paths, propagate = false) {
    function collect(index) {
      const tasks = new Set();
      for (const path of paths)
        for (const id of index.get(path) ?? []) tasks.add(id);
      // Upper bound on output invalidation. A rerun need not change any matching artifact.
      if (propagate)
        for (const task of tasks)
          for (const id of outputs.get(task) ?? []) tasks.add(id);
      return tasks;
    }
    const projectBased = collect(broad);
    const projectShards = new Set();
    for (const id of projectBased) {
      if (regular.has(id)) continue;
      projectShards.add(id);
      projectBased.delete(id);
    }
    return {
      projectShards,
      projectBased,
      fileBased: collect(fine),
      candidates: new Set(projectBased),
    };
  };
}
