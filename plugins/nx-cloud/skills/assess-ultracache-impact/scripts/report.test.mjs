import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addTimings,
  combinedCompute,
  observedCi,
  report,
  sum,
  totals,
  withSkips,
} from './report.mjs';

test('a task that was skipped does not also count as a hit', () => {
  const result = withSkips(sum([totals(4, 3, 1), totals(0, 0, 0)]), 8);
  assert.equal(result.skipped, 4);
  assert.equal(result.projectHits, 1);
  assert.equal(result.fileHits, 3);
  assert.equal(result.projectHitsAndSkips, 5);
  assert.equal(result.fileHitsAndSkips, 7);
  assert.equal(result.projectHitsAndSkipsPct, 62.5);
  assert.equal(result.fileHitsAndSkipsPct, 87.5);
  assert.equal(result.avoidedGainPp, 25);
  assert.equal(result.gainPp, 50);
  assert.equal(result.reductionPct, 66.67);
});

test('no candidates have no hit rate, but all opportunities are skipped', () => {
  const row = withSkips(totals(0, 0, 0), 3);
  assert.equal(row.projectHitRatePct, null);
  assert.equal(row.reductionPct, null);
  assert.equal(row.fileHitsAndSkipsPct, 100);
});

test('CI samples use only matched records, count skips separately and time misses only', () => {
  const rows = [
    {
      sha: 'a',
      candidates: ['x', 'y', 'z'],
      savedTasks: ['x'],
      remainingTasks: ['y'],
    },
  ];
  const ci = observedCi(
    [
      { sha: 'a', taskId: 'x', status: 'hit', durationMs: 1 },
      { sha: 'a', taskId: 'x', status: 'miss', durationMs: 2000 },
      { sha: 'a', taskId: 'y', status: 'miss' },
      { sha: 'a', taskId: 'z', status: 'skipped' },
      { sha: 'b', taskId: 'x', status: 'miss', durationMs: 5000 },
    ],
    rows
  );
  assert.equal(ci.matched, 4);
  assert.equal(ci.unmatched, 1);
  assert.equal(ci.observedHitRatePct, 33.33);
  assert.equal(ci.avoidedPct, 50);
  assert.equal(ci.timedProjectInvalidations, 2);
  assert.equal(ci.modeled.projectBased, 3);
  assert.equal(ci.modeledComputeMs.saved, 4000);
  assert.equal(observedCi([], rows).modeledComputeMs, null);
  assert.throws(
    () => observedCi([{ sha: 'a', taskId: 'x', status: 'bad' }], rows),
    /status/
  );
});

test('compute is omitted without data, and partial coverage never becomes a zero cost', () => {
  const summary = {
    ...withSkips(totals(3, 3, 1), 4),
    head: '0123456789abcdef',
    selection: { source: 'test', names: [] },
    warnings: [],
    probes: [],
    targets: [
      { name: 'test', ...withSkips(totals(2, 2, 1), 2) },
      { name: 'lint', ...withSkips(totals(1, 1, 0), 2) },
    ],
  };
  const targets = new Map([
    ['short', 'test'],
    ['long', 'test'],
    ['missing', 'lint'],
  ]);
  const rows = [{ savedTasks: ['short', 'missing'], remainingTasks: ['long'] }];
  assert.match(report(summary), /Fewer tasks executed/);
  assert.doesNotMatch(report(summary), /Less compute used/);
  const times = new Map([
    ['short', 100],
    ['long', 900],
  ]);
  addTimings(summary, rows, targets, times);
  assert.match(report(summary), /Less compute used/);
  assert.equal(summary.targets[0].reductionPct, 50);
  assert.equal(summary.targets[0].computeReductionPct, 10);
  assert.equal(summary.targets[1].computeReductionPct, undefined);
  assert.equal(summary.computeReductionPct, undefined);
  times.set('missing', 1000);
  addTimings(summary, rows, targets, times);
  assert.equal(summary.computeReductionPct, 55);
  assert.equal(summary.projectComputeMs, 2000);
  assert.equal(summary.fileComputeMs, 900);
});

test('matched CI samples provide task weights from timed misses only', () => {
  const weights = new Map();
  observedCi(
    [
      { sha: 'a', taskId: 'x', status: 'miss', durationMs: 250 },
      { sha: 'a', taskId: 'x', status: 'miss', durationMs: 750 },
      { sha: 'a', taskId: 'x', status: 'hit', durationMs: 10 },
    ],
    [{ sha: 'a', candidates: ['x'], savedTasks: ['x'], remainingTasks: [] }],
    weights
  );
  assert.equal(weights.get('x'), 500);
});

test('combined savings weight all regular executions and suites by baseline time', () => {
  const regular = {
    projectBased: 6,
    projectComputeMs: 900,
    fileComputeMs: 810,
    top: { total: { projectComputeMs: 500 } },
  };
  const split = {
    total: { allOrNothing: 2, allOrNothingMs: 100, fileBasedMs: 50 },
  };
  assert.deepEqual(combinedCompute(regular, split), {
    baselineMs: 1000,
    fileBasedMs: 860,
    savedMs: 140,
    computeReductionPct: 14,
  });
  assert.equal(combinedCompute(regular).computeReductionPct, 10);
  assert.equal(
    combinedCompute({ projectBased: 0 }, split).computeReductionPct,
    50
  );
  assert.equal(
    combinedCompute(regular, { total: { allOrNothing: 0 } })
      .computeReductionPct,
    10
  );
  assert.equal(combinedCompute({ projectBased: 0 }).computeReductionPct, null);
  assert.equal(combinedCompute({ projectBased: 1 }, split), null);
  assert.equal(combinedCompute(regular, { total: { allOrNothing: 1 } }), null);
});
