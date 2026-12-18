import assert from 'node:assert/strict';
import { test } from 'node:test';
import { atomizedRuns, findSuites, suiteResults } from './atomized.mjs';
import { report, topTargets, totals, withSkips } from './report.mjs';

function fixture() {
  const targets = {
    checks: {
      executor: 'nx:noop',
      dependsOn: [
        'checks--a.spec.ts',
        { target: 'checks--b.spec.ts' },
        'prepare',
      ],
    },
    'checks--a.spec.ts': {
      metadata: {
        testFileDirectives: {
          file: 'tests/a.spec.ts',
          'ignore-server-inputs': true,
        },
      },
    },
    'checks--b.spec.ts': {},
    'checks--merge-reports': {},
    prepare: {},
    'e2e-ci': { options: { command: 'node smoke.js' } },
    'build-e2e': {},
  };
  const tasks = Object.fromEntries(
    Object.keys(targets).map((t) => [
      'tests:' + t,
      { target: { project: 'tests', target: t } },
    ])
  );
  const plan = {
    graph: { nodes: { tests: { data: { root: 'tests', targets } } } },
    tasks: { tasks },
  };
  const ws = {
    targets: new Map(Object.keys(tasks).map((k) => [k, k])),
    owner: (f) => f.split('/')[0],
    info: (f) => ({ project: f.split('/')[0], prod: !f.includes('.spec.') }),
    ignoredProjects: new Set(),
    implicit: new Map([['app', new Set(['tests'])]]),
    consumers: () => [],
    sharedTasks: (files) =>
      new Set(files.includes('nx.json') ? Object.keys(tasks) : []),
  };
  const files = new Set(['tests/a.spec.ts', 'tests/b.spec.ts']);
  const graph = {
    direct: new Map([
      ['lib/button.ts', ['tests/helper.ts']],
      ['tests/helper.ts', ['tests/a.spec.ts']],
    ]),
    fallback: new Map(),
    barrels: new Set(['lib/index.ts']),
  };
  return { ws, plan, targets, files, graph };
}

test('detect non-E2E split test groups and leave smoke, build and merge targets alone', () => {
  const { ws, plan, files } = fixture();
  const suites = findSuites(plan, ws, files, {}, []);
  assert.deepEqual(
    suites.map((s) => s.name),
    ['tests:checks']
  );
  assert.deepEqual(
    suites[0].shards.map((s) => s.file),
    [...files]
  );
  assert.deepEqual(
    findSuites(plan, ws, files, { regular: ['tests:checks'] }, []),
    []
  );
});
test('missing spec or selected subset cannot be mistaken for an entire suite', () => {
  const { ws, plan, files } = fixture();
  const warnings = [];
  ws.targets.delete('tests:checks--a.spec.ts');
  assert.deepEqual(findSuites(plan, ws, files, {}, warnings), []);
  assert.equal(warnings.length, 1);
  assert.throws(
    () => findSuites(plan, ws, files, { atomized: ['tests:checks'] }, []),
    /No complete/
  );
});
test('per-spec traversal follows helpers, deduplicates changes and respects server inputs', () => {
  const { ws, plan, files, graph } = fixture();
  const suites = findSuites(plan, ws, files, {}, []);
  const ids = (...changed) =>
    atomizedRuns(suites, ws, graph, changed).flatMap((a) => a.fileBasedTasks);
  assert.deepEqual(ids('lib/index.ts'), []);
  assert.deepEqual(ids('lib/button.ts', 'tests/helper.ts', 'tests/a.spec.ts'), [
    'tests:checks--a.spec.ts',
  ]);
  assert.deepEqual(ids('app/entry.ts'), ['tests:checks--b.spec.ts']);
  assert.equal(ids('tests/playwright.config.ts').length, 2);
  assert.equal(ids('nx.json').length, 2);
  assert.equal(ids('lib/button.ts', 'tests/b.spec.ts').length, 2);
});
test('a whole suite is charged only for commits where at least one of its own shards runs', () => {
  const suites = [
    { name: 'one', shards: [{ id: 'a' }, { id: 'b' }] },
    { name: 'two', shards: [{ id: 'c' }] },
  ];
  const rows = [
    { atomized: [] },
    { atomized: [{ name: 'one', fileBasedTasks: ['b'] }] },
    {
      atomized: [
        { name: 'one', fileBasedTasks: ['a', 'b'] },
        { name: 'two', fileBasedTasks: ['c'] },
      ],
    },
  ];
  const durations = new Map([
    ['a', 400],
    ['b', 100],
    ['c', 1000],
  ]);
  const result = suiteResults(suites, rows, durations);
  assert.deepEqual(result.total, {
    allOrNothing: 5,
    fileBased: 4,
    fewerTasksPct: 20,
    allOrNothingMs: 2000,
    fileBasedMs: 1600,
    lessComputePct: 20,
  });
  assert.equal(result.suites[0].lessComputePct, 40);
  assert.equal(result.suites[1].activeCommits, 1);
  durations.delete('a');
  assert.equal(
    suiteResults(suites, rows, durations).total.lessComputePct,
    undefined
  );
  assert.equal(
    suiteResults(suites, [{ atomized: [] }], durations).total.allOrNothing,
    0
  );
  const text = report({
    targets: [],
    warnings: [],
    head: '12345',
    selection: { names: [] },
    probes: [],
    atomized: result,
  });
  assert.match(text, /All or nothing.*File-based atomized/);
  assert.doesNotMatch(text, /Regular targets/);
});
test('top five rank by baseline compute, with task count fallback and a separate subtotal', () => {
  const targets = Array.from({ length: 6 }, (_, i) => ({
    name: String(i),
    ...withSkips(totals(10, 6 - i, 1), 10),
    projectComputeMs: (i + 1) * 1000,
    fileComputeMs: 200,
  }));
  const top = topTargets(targets);
  assert.equal(top.targets.length, 5);
  assert.equal(top.targets[0].name, '5');
  assert.equal(top.total.total, 50);
  assert.equal(top.total.projectComputeMs, 20000);
  assert.equal(top.total.computeReductionPct, 95);
  delete targets[1].projectComputeMs;
  assert.equal(topTargets(targets).targets[0].name, '0');
});
