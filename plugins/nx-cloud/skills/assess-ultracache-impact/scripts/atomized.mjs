import path from 'node:path/posix';

// A target name alone cannot distinguish a test shard from a standalone
// smoke test, a build, or a report merger. Resolve every shard to a real file.
export function findSuites(plan, ws, files, options, warnings) {
  const forced = new Set(options.atomized ?? []);
  const regular = new Set(options.regular ?? []);
  const suites = new Map(),
    incomplete = new Set(),
    found = new Set();
  // An aggregate target may group shards even without the conventional
  // parent--spec.ts naming. Only accept actual child target dependencies.
  const parentOf = new Map();
  for (const [project, node] of Object.entries(plan.graph.nodes)) {
    const parents = new Map();
    for (const [name, config] of Object.entries(node.data.targets ?? {})) {
      if (config.executor !== 'nx:noop' && !forced.has(project + ':' + name))
        continue;
      for (const dep of config.dependsOn ?? []) {
        const child = typeof dep === 'string' ? dep : dep.target;
        if (child && !dep.projects && !dep.dependencies)
          parents.set(child, name);
      }
    }
    parentOf.set(project, parents);
  }
  for (const id of ws.targets.keys()) {
    const { project, target, configuration } = plan.tasks.tasks[id].target;
    const separator = target.indexOf('--');
    const declared = parentOf.get(project).get(target);
    const parent = separator > 0 ? target.slice(0, separator) : declared;
    if (!parent) continue;
    const selector = project + ':' + parent;
    if (regular.has(selector)) continue;
    const { root, targets } = plan.graph.nodes[project].data;
    const config = targets[target],
      meta = config.metadata ?? {};
    const suffix = separator > 0 ? target.slice(separator + 2) : target;
    if (suffix === 'merge-reports') continue;
    const test = meta.testFileDirectives;
    if (separator < 1 && !test?.file) continue;
    const evidence = [
      parent,
      config.executor,
      ...(meta.technologies ?? []),
      config.options?.command,
    ].join(' ');
    const groupedTest =
      parent === declared &&
      (test?.file || /\.(?:spec|test|cy)\.[cm]?[jt]sx?$/.test(suffix));
    if (
      !forced.has(selector) &&
      !groupedTest &&
      !/\b(playwright|cypress|e2e)\b/i.test(evidence)
    )
      continue;
    if (!test?.file && !forced.has(selector) && !targets[parent]) continue;
    const name = selector + (configuration ? ':' + configuration : '');
    const file = [test?.file, suffix]
      .filter(Boolean)
      .flatMap((f) => [path.join(root, f), path.normalize(f)])
      .find((f) => files.has(f));
    if (!file) {
      incomplete.add(name);
      continue;
    }
    const servers = new Set(),
      omitted = new Set();
    for (const dep of config.dependsOn ?? []) {
      if (typeof dep === 'object' && Array.isArray(dep.projects))
        for (const p of dep.projects)
          if (ws.projects.has(p))
            (dep.inputs === false ? omitted : servers).add(p);
    }
    for (const [p, dependents] of ws.implicit)
      if (dependents.has(project) && !omitted.has(p)) servers.add(p);
    const ignore = test?.['ignore-server-inputs'] === true;
    const suite = suites.get(name) ?? {
      name,
      project,
      selector,
      parent,
      shards: [],
    };
    suite.shards.push({
      id,
      target,
      file,
      servers: ignore ? [] : [...servers],
      ignoreServerInputs: ignore,
    });
    suites.set(name, suite);
  }
  // Do not present a hand-picked subset of the children as a whole suite.
  for (const suite of suites.values()) {
    const targets = plan.graph.nodes[suite.project].data.targets;
    const selected = new Set(suite.shards.map((s) => s.target));
    for (const dep of targets[suite.parent]?.dependsOn ?? []) {
      const child = typeof dep === 'string' ? dep : dep.target;
      if (!child || dep.projects || dep.dependencies || selected.has(child))
        continue;
      if (
        targets[child]?.metadata?.testFileDirectives?.file ||
        (child.startsWith(suite.parent + '--') && /\.[cm]?[jt]sx?$/.test(child))
      )
        incomplete.add(suite.name);
    }
  }
  for (const name of incomplete) {
    warnings.push(
      'Could not map every test file for ' +
        name +
        '. Kept the group in regular targets.'
    );
    suites.delete(name);
  }
  for (const s of suites.values()) found.add(s.selector);
  for (const selector of forced)
    if (!found.has(selector))
      throw new Error(
        'No complete atomized suite found for ' +
          selector +
          '. Check --targets and the test file paths.'
      );
  return [...suites.values()];
}

// HTTP calls have no static import edge to the server code they exercise.
// Only replace a server edge when the caller supplies roots for that pair.
export function mapServerInputs(suites, inputs, ws, files) {
  const entries = (value, name) => {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !Object.keys(value).length
    )
      throw new Error('Expected a nonempty object for ' + name);
    return Object.entries(value);
  };
  const shards = new Map(suites.flatMap((s) => s.shards.map((t) => [t.id, t])));
  for (const [id, servers] of entries(inputs, '--e2e-server-inputs')) {
    const shard = shards.get(id);
    if (!shard)
      throw new Error('Unknown split task in --e2e-server-inputs: ' + id);
    for (const [server, roots] of entries(servers, id)) {
      if (!shard.servers.includes(server))
        throw new Error('Unknown or excluded server ' + server + ' for ' + id);
      if (!Array.isArray(roots) || !roots.length)
        throw new Error(
          'Expected server input files for ' + id + ' and ' + server
        );
      for (const file of roots) {
        const info = ws.info(file);
        if (
          !files.has(file) ||
          !info?.prod ||
          (info.project !== server && !ws.consumers(info.project).has(server))
        )
          throw new Error(
            'Invalid server input ' +
              JSON.stringify(file) +
              ' for ' +
              id +
              ' and ' +
              server
          );
      }
    }
    shard.serverInputs = Object.assign(Object.create(null), servers);
  }
}

// Use the test module as the root for each shard. Test helpers and fixtures
// can themselves import changed files, even though they are not production.
export function atomizedRuns(suites, ws, graph, changed, run, projectShards) {
  if (!suites.length) return [];
  const seeds = changed.filter(
    (f) => !graph.barrels.has(f) && !ws.ignoredProjects.has(ws.owner(f))
  );
  const shared = ws.sharedTasks(seeds);
  const reached = new Set(seeds),
    servers = new Set(),
    untraced = new Set(),
    configs = new Set();
  for (const file of seeds) {
    const info = ws.info(file);
    if (info?.prod) {
      for (const p of [info.project, ...ws.consumers(info.project)]) {
        servers.add(p);
        // Assets and configuration may be loaded without an import.
        if (!graph.isSource(file)) untraced.add(p);
      }
    }
  }
  for (const file of reached) {
    const owner = ws.owner(file);
    if (
      owner &&
      /(^|\/)(?:(playwright|cypress)\.config\.[^/]+|global[-.]?(setup|teardown)\.[^/]+|package\.json|tsconfig[^/]*\.json|project\.json)$/i.test(
        file
      )
    )
      configs.add(owner);
    for (const importer of graph.direct.get(file) ?? []) reached.add(importer);
    if (owner && !graph.barrels.has(file))
      for (const importer of graph.fallback.get(owner) ?? [])
        reached.add(importer);
  }
  const runs = [];
  for (const suite of suites) {
    let projectMiss = false;
    const fileBasedTasks = [];
    for (const s of suite.shards) {
      if (run?.allowed && !run.allowed.has(s.id)) continue;
      const affected = s.servers.filter((p) => servers.has(p));
      if (projectShards?.has(s.id) || affected.length) projectMiss = true;
      if (
        run?.retryMisses?.has(s.id) ||
        reached.has(s.file) ||
        configs.has(suite.project) ||
        shared.has(s.id) ||
        affected.some((p) => {
          const roots = s.serverInputs?.[p];
          return !roots || untraced.has(p) || roots.some((f) => reached.has(f));
        })
      )
        fileBasedTasks.push(s.id);
    }
    if (projectMiss || fileBasedTasks.length)
      runs.push({ name: suite.name, fileBasedTasks });
  }
  return runs;
}

// Each entry represents one full baseline suite, even when every file hits.
export function suiteResults(suites, rows, durations) {
  if (!suites.length) return;
  const pct = (a, b) => (a ? Number(((100 * (a - b)) / a).toFixed(2)) : null);
  function compare(allOrNothing, fileBased, allMs, fileMs) {
    const result = {
      allOrNothing,
      fileBased,
      fewerTasksPct: pct(allOrNothing, fileBased),
    };
    if (allOrNothing && Number.isFinite(allMs) && Number.isFinite(fileMs)) {
      result.allOrNothingMs = Math.round(allMs);
      result.fileBasedMs = Math.round(fileMs);
      result.lessComputePct = pct(allMs, fileMs);
    }
    return result;
  }
  const results = suites.map((suite) => {
    const active = rows.flatMap((r) =>
      r.atomized.filter((a) => a.name === suite.name)
    );
    const ids = active.flatMap((a) => a.fileBasedTasks);
    const baseline = active.length * suite.shards.length;
    const allMs =
      active.length *
      suite.shards.reduce((sum, s) => sum + durations.get(s.id), 0);
    const fileMs = ids.reduce((sum, id) => sum + durations.get(id), 0);
    return {
      name: suite.name,
      shards: suite.shards.length,
      activeCommits: active.length,
      ...compare(baseline, ids.length, allMs, fileMs),
    };
  });
  const sum = (k) =>
    results.reduce((n, s) => n + (s.allOrNothing ? s[k] : 0), 0);
  const shards = suites.flatMap((s) => s.shards);
  return {
    suites: results,
    serverInputs: {
      mapped: shards.reduce(
        (n, s) => n + Object.keys(s.serverInputs ?? {}).length,
        0
      ),
      total: shards.reduce((n, s) => n + (s.servers?.length ?? 0), 0),
    },
    total: compare(
      sum('allOrNothing'),
      sum('fileBased'),
      sum('allOrNothingMs'),
      sum('fileBasedMs')
    ),
  };
}
