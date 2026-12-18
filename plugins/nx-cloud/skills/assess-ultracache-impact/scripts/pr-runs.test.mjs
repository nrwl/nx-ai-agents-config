import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onlyIgnored, prHistory, prTotals, restrictRun } from './pr-runs.mjs';

function run(id, revision, extras = {}) {
  return {
    id,
    pr: 7,
    startedAt: '2026-12-15T00:0' + id + ':00Z',
    baseSha: 'a'.repeat(40),
    sha: revision.repeat(40),
    ...extras,
  };
}
const start = '2026-12-10T00:00:00Z';

test('PR replay sorts by date, counts retries once and compares only changed PR paths across pushes', () => {
  const read = (_base, sha) =>
    new Map(
      sha.startsWith('b')
        ? [
            ['ui', 'one'],
            ['app', 'one'],
          ]
        : [
            ['ui', 'one'],
            ['tools', 'two'],
          ]
    );
  const { commits, coverage } = prHistory(
    [
      run(3, 'c'),
      run(2, 'b', { misses: ['lint'] }),
      run(1, 'b'),
      run(1, 'b'),
      run(4, 'c', { pr: 8 }),
    ],
    start,
    read
  );
  assert.equal(coverage.duplicateIds, 1);
  assert.deepEqual(
    commits.map((x) => x.files),
    [['ui', 'app'], [], ['tools', 'app'], ['ui', 'tools']]
  );
  assert.deepEqual(
    commits.map((x) => x.retry),
    [false, true, false, false]
  );
  assert.deepEqual([...commits[1].retryMisses], ['lint']);
});

test('missing inputs and attempts with no task records get explicit coverage counts', () => {
  const { coverage } = prHistory(
    [
      run(1, 'b', { taskIds: [] }),
      run(2, 'c', { baseSha: null }),
      run(3, 'd', { startedAt: '2025-01-10T00:00:00Z' }),
      run(4, 'e'),
      run(5, 'f'),
    ],
    start,
    (_, sha) => {
      if (sha.startsWith('e')) throw { stderr: 'fatal: bad object' };
      return new Map();
    }
  );
  assert.deepEqual(coverage, {
    provided: 5,
    duplicateIds: 0,
    withoutTasks: 1,
    missingRefs: 1,
    beforeWindow: 1,
    unavailableDiff: 1,
  });
});

test('only recorded tasks and unchanged-retry misses are included in modeled executions', () => {
  const result = {
    candidates: new Set(['a', 'b']),
    projectBased: new Set(['a', 'b']),
    fileBased: new Set(['b']),
  };
  restrictRun(
    result,
    {
      pr: '7',
      allowed: new Set(['a', 'c']),
      retryMisses: new Set(['c', 'shard']),
    },
    new Map([
      ['a', 'test'],
      ['c', 'lint'],
    ])
  );
  assert.deepEqual([...result.projectBased], ['a', 'c']);
  assert.deepEqual([...result.fileBased], ['c']);
  assert.deepEqual([...result.candidates], ['a', 'c']);
});

test('ignore patterns exclude deleted project files and path matches, keeping mixed activity and retries', () => {
  const ws = {
    owner: () => undefined,
    roots: new Map([['apps/service', 'server']]),
    ignoredProjects: new Set(['server']),
  };
  const check = (files) => onlyIgnored(files, ws, (f) => f.startsWith('docs/'));
  assert.equal(check(['apps/service/src/deleted.ts', 'docs/a.md']), true);
  assert.equal(check(['apps/service/a.ts', 'client/src/app.ts']), false);
  assert.equal(check(['other.md']), false);
  assert.equal(check([]), false);
});

test('PR rollups retain separate regular and atomized baselines', () => {
  const row = {
    pr: '5',
    opportunities: 2,
    projectBased: 2,
    fileBased: 1,
    savedTasks: ['x'],
    atomized: [{ name: 'checks', fileBasedTasks: ['a'] }],
  };
  const [r] = prTotals(
    [row, row],
    [{ name: 'checks', shards: [{ id: 'a' }, { id: 'b' }] }],
    new Map([
      ['x', 500],
      ['a', 50],
      ['b', 10],
    ])
  );
  assert.equal(r.savedMs, 1000);
  assert.equal(r.allOrNothingMs, 120);
  assert.equal(r.fileBasedMs, 100);
  assert.equal(r.runs, 2);
});
