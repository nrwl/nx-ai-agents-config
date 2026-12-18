import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prHistory } from './pr-runs.mjs';
import { githubRuns } from './pr-sources.mjs';

const start = '2026-12-10T00:00:00Z';
const linked = {
  number: 1,
  base: { sha: 'a'.repeat(40) },
  head: { sha: 'f'.repeat(40) },
};
const run = (id, c) => ({
  id,
  created_at: '2026-12-11T0' + id + ':00:00Z',
  run_attempt: 1,
  head_sha: c.repeat(40),
  pull_requests: [linked],
});
test('GitHub replays workflow head revisions and preserves the latest push across delayed retries', () => {
  const { attempts, github } = githubRuns('ci.yml', start, (endpoint) => {
    if (endpoint.endsWith('/attempts/2'))
      return { run_started_at: '2026-12-11T03:00:00Z' };
    assert.match(endpoint, /ci.yml\/runs\?event=pull_request/);
    if (endpoint.endsWith('page=1'))
      return {
        total_count: 4,
        workflow_runs: [{ ...run(1, 'b'), run_attempt: 2 }, run(2, 'c')],
      };
    return {
      total_count: 4,
      workflow_runs: [run(4, 'd'), { ...run(5, 'e'), pull_requests: [] }],
    };
  });
  assert.equal(github.unlinked, 1);
  assert.equal(attempts.length, 4);
  const { commits } = prHistory(
    attempts,
    start,
    (_, s) => new Map(s[0] === 'b' ? [['A', '1']] : [['B', '2']])
  );
  assert.deepEqual(
    commits.map((r) => r.sha[0]),
    ['b', 'c', 'b', 'd']
  );
  assert.deepEqual(
    commits.map((r) => r.files),
    [['A'], ['B', 'A'], [], []]
  );
  assert.equal(commits[2].retry, true);
});
test('ambiguous or incomplete GitHub exports cannot silently pass as a full replay', () => {
  assert.throws(
    () => githubRuns('ci.yml', start, () => ({ total_count: 1001 })),
    /1,000/
  );
  assert.throws(
    () =>
      githubRuns('ci.yml', start, () => ({
        total_count: 1,
        workflow_runs: [{ ...run(1, 'a'), pull_requests: [linked, linked] }],
      })),
    /1 unlinked/
  );
  assert.throws(() => githubRuns('../ci.yml', start), /filename/);
});
