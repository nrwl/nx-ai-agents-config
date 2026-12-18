// Invoke this script by absolute path from an Nx workspace root.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  atomizedRuns,
  findSuites,
  mapServerInputs,
  suiteResults,
} from './atomized.mjs';
import {
  ignoredFile,
  onlyIgnored,
  prHistory,
  prTotals,
  restrictRun,
} from './pr-runs.mjs';
import {
  addTimings,
  combinedCompute,
  observedCi,
  sum,
  topTargets,
  totals,
  withSkips,
  writeResults,
} from './report.mjs';

const { values: args } = parseArgs({
  options: {
    since: {
      type: 'string',
      default: new Date(Date.now() - 7 * 86400000).toISOString(),
    },
    out: { type: 'string' },
    workspace: { type: 'string' },
    'pr-base': { type: 'string' },
    'github-workflow': { type: 'string' },
    targets: { type: 'string' },
    graph: { type: 'string' },
    'file-map': { type: 'string' },
    'assume-outputs-change': { type: 'boolean' },
    'ignore-target': { type: 'string', multiple: true, default: [] },
    'ignore-path': { type: 'string', multiple: true, default: [] },
    'ignore-project': { type: 'string', multiple: true, default: [] },
    ci: { type: 'string' },
    'pr-runs': { type: 'string' },
    timings: { type: 'string' },
    'e2e-server-inputs': { type: 'string' },
    atomized: { type: 'string', multiple: true },
    regular: { type: 'string', multiple: true },
    probe: { type: 'string', multiple: true, default: [] },
    help: { type: 'boolean' },
  },
});
if (args.help) {
  console.log(
    'node /path/to/run.mjs [--workspace <Nx root>] [--since <date>] [--targets test,lint] [--out <dir>] [--ignore-target <glob>] [--ignore-project <glob>] [--ignore-path <glob>] [--assume-outputs-change] [--atomized project:target] [--regular project:target] [--e2e-server-inputs <JSON>] [--probe <path>] [--graph <Nx JSON> --file-map <Nx file map>] [--pr-base <branch> | --github-workflow <ci.yml> | --pr-runs <pipeline JSON> | --ci <task samples JSON>] [--timings <task duration map JSON>]'
  );
  process.exit(0);
}
// Resolve explicit paths from the caller, then load Nx and TypeScript from the selected workspace.
if (args.workspace) {
  for (const key of [
    'out',
    'graph',
    'file-map',
    'ci',
    'pr-runs',
    'timings',
    'e2e-server-inputs',
  ])
    if (args[key]) args[key] = path.resolve(args[key]);
  process.chdir(args.workspace);
}
if (
  ['ci', 'pr-runs', 'pr-base', 'github-workflow'].filter((k) => args[k] != null)
    .length > 1
)
  throw new Error(
    'Choose one of --ci, --pr-runs, --pr-base or --github-workflow.'
  );
if (args.graph && args.targets)
  throw new Error(
    'Choose --graph or --targets. A saved graph already selects the tasks.'
  );
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const times = args.timings ? json(args.timings) : {};
if (
  !times ||
  typeof times !== 'object' ||
  Array.isArray(times) ||
  Object.values(times).some((ms) => !Number.isFinite(ms) || ms <= 0)
)
  throw new Error(
    '--timings expects a JSON object mapping Nx task IDs to positive mean cache-miss durations in milliseconds.'
  );
const durations = new Map(Object.entries(times));
if (!existsSync('nx.json') || git('rev-parse', '--show-prefix'))
  throw new Error('Run from the Nx workspace at the Git root.');
const head = git('rev-parse', 'HEAD');
const { discoverTargets, jsonConfig, taskGraph } = await import(
  './workspace.mjs'
);
const { history, moves, replayPaths, sourceTree } = await import(
  './history.mjs'
);
const { importGraphs } = await import('./imports.mjs');
const { taskIndex } = await import('./task-index.mjs');
const { ignoreMatcher, workspace } = await import('./model.mjs');
const warnings = [];
let attempts, prSource, github;
if (args['pr-runs']) {
  attempts = json(args['pr-runs']);
  prSource = 'export';
} else if (args['pr-base']) {
  const { branchRuns } = await import('./pr-sources.mjs');
  attempts = branchRuns(args['pr-base'], args.since);
  prSource = 'branch';
} else if (args['github-workflow']) {
  const { githubRuns } = await import('./pr-sources.mjs');
  ({ attempts, github } = githubRuns(args['github-workflow'], args.since));
  prSource = 'github';
}
const { commits, skipped, shallow, coverage } = attempts
  ? prHistory(attempts, args.since, undefined, prSource === 'branch')
  : history(args.since, head);
if (coverage?.unavailableDiff)
  warnings.push(
    'Some revisions are missing locally. Fetch the PR heads and base history and rerun.'
  );
if (shallow)
  warnings.push('Shallow Git history. The selected window may be incomplete.');
if (skipped)
  warnings.push(
    skipped +
      ' root or shallow boundary commits skipped because there was no parent.'
  );
if (git('status', '--porcelain', '--untracked-files=no'))
  warnings.push(
    'Tracked edits are present. The Nx graph uses the working tree and source imports use HEAD.'
  );
const out = args.out
  ? path.resolve(args.out)
  : mkdtempSync(path.join(tmpdir(), 'ultracache-impact-'));
mkdirSync(out, { recursive: true });
const nx = jsonConfig('nx.json');
const selection = args.graph
  ? { source: 'saved graph', names: [] }
  : discoverTargets(args.targets);
if (selection.source === 'common targets')
  warnings.push(
    'No literal Nx workflow targets found. Verify the common targets or specify --targets.'
  );
const ignore = {
  targets: args['ignore-target'],
  projects: args['ignore-project'],
  paths: args['ignore-path'],
};
const ignoreTarget = ignoreMatcher(ignore.targets);
const ignorePath = ignoreMatcher(ignore.paths);
selection.names = selection.names.filter((t) => !ignoreTarget(t));
if (!args.graph && !selection.names.length)
  throw new Error('No targets left after filtering.');
const plan = args.graph ?? path.join(out, 'nx-tasks.json');
if (!args.graph) taskGraph(plan, selection.names);
const mapFile =
  args['file-map'] ??
  path.join(
    process.env.NX_WORKSPACE_DATA_DIRECTORY ??
      nx.workspaceDataDirectory ??
      '.nx/workspace-data',
    'file-map.json'
  );
if (!existsSync(mapFile))
  throw new Error(
    'Missing Nx file map. Enable Nx project graph caching or pass --file-map from this checkout.'
  );
const map = json(mapFile);
const nxGraph = json(plan);
const ws = workspace(nxGraph, nx.namedInputs, map.fileMap ?? map, ignore);
if (!ws.targets.size)
  throw new Error(
    'No cacheable tasks in the Nx graph. Check --targets and task cache settings.'
  );
const renamed = coverage ? new Map() : moves(commits[0].parent, head);
const unresolved = new Set();
const snapshot = sourceTree(head, ws.roots);
const imports = importGraphs(snapshot, ws, unresolved);
const suites = findSuites(nxGraph, ws, snapshot.files, args, warnings);
if (args['e2e-server-inputs'])
  mapServerInputs(suites, json(args['e2e-server-inputs']), ws, snapshot.files);
const shardIds = new Set(suites.flatMap((s) => s.shards.map((t) => t.id)));
const regularTargets = new Map(
  [...ws.targets].filter(([id]) => !shardIds.has(id))
);
// Materialize just the reverse-index entries this replay or a probe can query.
const paths = new Map();
const queried = new Set(args.probe);
for (const run of commits) {
  const included = run.files.filter((f) => !ignoredFile(f, ws, ignorePath));
  const resolved = replayPaths(included, snapshot.files, renamed);
  resolved.files = resolved.files.filter(
    (f) => !ignoredFile(f, ws, ignorePath)
  );
  paths.set(run, resolved);
  for (const file of resolved.files) queried.add(file);
}
const affectedTasks = taskIndex(
  nxGraph,
  ws,
  imports,
  snapshot.files,
  queried,
  regularTargets
);
const propagate = !!args['assume-outputs-change'];
if (propagate)
  warnings.push(
    'Sensitivity estimate assumes each invalidated prerequisite changes matching outputs.'
  );
if (imports.outsideGraph.size)
  warnings.push(
    'The Nx graph omits ' +
      imports.outsideGraph.size +
      ' project link(s) found in source. Both modes limit dependency inputs to the Nx graph. See outsideGraph in details.json.'
  );
const rows = [],
  byLibrary = new Map(),
  byTarget = new Map();
const taskCounts = new Map();
for (const name of regularTargets.values())
  taskCounts.set(name, (taskCounts.get(name) ?? 0) + 1);

const sorted = (map) =>
  [...map.values()].sort(
    (a, b) => b.saved - a.saved || a.name.localeCompare(b.name)
  );
function add(map, name, row) {
  map.set(name, { name, ...sum([map.get(name) ?? totals(0, 0, 0), row]) });
}
function replay(files, scope, run) {
  const { projectShards, ...simulated } = affectedTasks(files, propagate);
  restrictRun(simulated, run, regularTargets);
  const { candidates, projectBased, fileBased } = simulated;
  if (scope === 'commit' && run?.allowed)
    for (const id of run.allowed)
      if (regularTargets.has(id)) candidates.add(id);
  const result = totals(candidates.size, projectBased.size, fileBased.size);
  if (scope === 'library') return result;
  const atomized = atomizedRuns(suites, ws, imports, files, run, projectShards);
  if (scope === 'probe') return { ...result, atomized };
  const byTargetForCommit = {};
  for (const [name, ids] of Map.groupBy(candidates, (id) =>
    ws.targets.get(id)
  )) {
    const counts = totals(
      ids.length,
      ids.filter((id) => projectBased.has(id)).length,
      ids.filter((id) => fileBased.has(id)).length
    );
    add(byTarget, name, counts);
    byTargetForCommit[name] = counts;
  }
  return {
    ...withSkips(result, regularTargets.size),
    byTarget: byTargetForCommit,
    atomized,
    candidates: [...candidates].sort(),
    savedTasks: [...projectBased.difference(fileBased)].sort(),
    remainingTasks: [...fileBased].sort(),
  };
}
const ignoredChanges = [];
for (const run of commits) {
  const { sha, date, title, files: changed } = run;
  if (
    onlyIgnored(changed.length ? changed : run.fullPaths ?? [], ws, ignorePath)
  ) {
    ignoredChanges.push(run.runId ?? sha);
    continue;
  }
  const { files, unmatched } = paths.get(run);
  for (const [name, subset] of Map.groupBy(files, ws.owner)) {
    if (ws.projects.get(name)?.isLibrary)
      add(byLibrary, name, replay(subset, 'library', run));
  }
  rows.push({
    sha,
    date,
    title,
    fileCount: changed.length,
    matchedFiles: files.length,
    ...(run.pr
      ? { pr: run.pr, runId: run.runId, baseSha: run.parent, retry: run.retry }
      : {}),
    ...replay(files, 'commit', run),
    files: changed,
    unmatched,
    ignoredBarrels: files.filter((f) => imports.barrels.has(f)),
    unmapped: files.filter((f) => !ws.owner(f)),
  });
  if (rows.length % 25 === 0)
    console.error('Replayed ' + rows.length + '/' + commits.length);
}
if (!rows.length)
  throw new Error('No runs left after applying ignore patterns.');
const count = (key) => rows.reduce((n, r) => n + r[key].length, 0);
const probes = args.probe.map((file) => {
  if (ignoredFile(file, ws, ignorePath))
    throw new Error('Probe excluded by ignore patterns: ' + file);
  if (!snapshot.files.has(file))
    throw new Error('Unknown probe file at HEAD: ' + file);
  return {
    file,
    ignoredBarrel: imports.barrels.has(file),
    ...replay([file], 'probe'),
  };
});
for (const [name, count] of taskCounts) {
  const row = byTarget.get(name) ?? { name, ...totals(0, 0, 0) };
  byTarget.set(name, withSkips(row, count * rows.length));
}
const samples = args.ci ? json(args.ci) : undefined;
if (args.ci && !Array.isArray(samples))
  throw new Error('--ci expects a JSON array');
const summary = {
  model: 'task-inputs',
  assumeOutputsChange: propagate,
  since: args.since,
  head,
  out,
  selection,
  ignore,
  commits: rows.length,
  ignoredChanges: ignoredChanges.length,
  ...(coverage
    ? {
        prSource,
        github,
        prCoverage: {
          ...coverage,
          included: rows.length,
          prs: new Set(rows.map((r) => r.pr)).size,
          retries: rows.filter((r) => r.retry).length,
        },
      }
    : {}),
  shallow,
  skipped,
  projects: [...ws.projects.values()].filter((p) =>
    p.tasks.some((t) => regularTargets.has(t.id))
  ).length,
  tasks: regularTargets.size,
  atomizedTasks: shardIds.size,
  ...withSkips(sum(rows), regularTargets.size * rows.length),
  targets: sorted(byTarget),
  probes,
  unmatchedPaths: count('unmatched'),
  unmappedPaths: count('unmapped'),
  ignoredBarrelChanges: count('ignoredBarrels'),
  commitsWithoutCandidates: rows.filter((r) => !r.opportunities).length,
  unresolved: unresolved.size,
  fallbackEdges: [...imports.fallback.values()].reduce(
    (n, set) => n + set.size,
    0
  ),
  movedPackages: Object.fromEntries(renamed),
  warnings,
  ci: samples
    ? observedCi(
        samples.filter((s) => !shardIds.has(s.taskId)),
        rows,
        durations
      )
    : undefined,
};
addTimings(summary, rows, regularTargets, durations);
summary.top = topTargets(summary.targets);
if (suites.length) {
  const bySuite = new Map(
    suites.map((s) => [s.name, s.shards.map((t) => t.id)])
  );
  if (samples) {
    const runs = rows.map((r) => {
      const candidates = r.atomized.flatMap((a) => bySuite.get(a.name));
      const remainingTasks = r.atomized.flatMap((a) => a.fileBasedTasks);
      return {
        sha: r.sha,
        candidates,
        remainingTasks,
        savedTasks: candidates.filter((id) => !remainingTasks.includes(id)),
      };
    });
    summary.atomizedCi = observedCi(
      samples.filter((s) => shardIds.has(s.taskId)),
      runs,
      durations
    );
  }
  summary.atomized = suiteResults(suites, rows, durations);
}
summary.combined = combinedCompute(summary, summary.atomized);
if (coverage) imports.prs = prTotals(rows, suites, durations);
imports.ignoredChanges = ignoredChanges;
imports.suites = suites;
writeResults(out, summary, rows, sorted(byLibrary), unresolved, imports);
console.log(JSON.stringify(summary, null, 2));
