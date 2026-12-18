import { execFileSync } from 'node:child_process';
import path from 'node:path/posix';
import { suiteResults } from './atomized.mjs';
import { sum } from './report.mjs';

// Deleted paths may only have a surviving parent project root in the checkout.
export function ignoredFile(file, ws, ignorePath) {
  if (ignorePath(file)) return true;
  if (!ws.ignoredProjects.size) return false;
  let project = ws.owner(file);
  if (!project) {
    let dir = path.dirname(file);
    while (dir !== '.' && !ws.roots.has(dir)) dir = path.dirname(dir);
    if (dir !== '.') project = ws.roots.get(dir);
  }
  return ws.ignoredProjects.has(project);
}

export function onlyIgnored(files, ws, ignorePath) {
  return files.length > 0 && files.every((f) => ignoredFile(f, ws, ignorePath));
}

const git = (...args) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 128 * 1024 ** 2,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
const validSha = (s) =>
  typeof s === 'string' && /^(?:[\da-f]{40}|[\da-f]{64})$/i.test(s);

// Compare the PR's changes relative to its merge base at each push. This
// avoids charging a rebase for every unrelated commit on the base branch.
function prTree(base, head) {
  const parts = git(
    'diff',
    '--no-ext-diff',
    '--no-renames',
    '--raw',
    '--no-abbrev',
    '-z',
    base + '...' + head,
    '--'
  ).split('\0');
  const tree = new Map();
  for (let i = 0; i < parts.length - 1; i += 2) {
    const [, mode, , blob] = parts[i].split(' ');
    tree.set(parts[i + 1], mode + ' ' + blob);
  }
  return tree;
}

export function prHistory(
  input,
  since,
  readTree = prTree,
  preserveOrder = false
) {
  if (!Array.isArray(input)) throw new Error('--pr-runs expects a JSON array');
  const start =
    Number(
      git('rev-parse', '--since=' + since)
        .trim()
        .split('=')[1]
    ) * 1000;
  const previous = new Map(),
    seen = new Set(),
    commits = [];
  const coverage = {
    provided: input.length,
    beforeWindow: 0,
    duplicateIds: 0,
    withoutTasks: 0,
    missingRefs: 0,
    unavailableDiff: 0,
  };
  const runs = preserveOrder
    ? input
    : [...input].sort(
        (a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)
      );
  for (const r of runs) {
    if (
      !r.id ||
      !r.pr ||
      !Number.isFinite(Date.parse(r.startedAt)) ||
      [r.taskIds, r.misses].some(
        (v) =>
          v != null &&
          (!Array.isArray(v) || v.some((id) => typeof id !== 'string'))
      )
    )
      throw new Error(
        'Each PR run needs id, pr, startedAt and optional string arrays taskIds and misses'
      );
    if (Date.parse(r.startedAt) < start) {
      coverage.beforeWindow++;
      continue;
    }
    if (seen.has(r.id)) {
      coverage.duplicateIds++;
      continue;
    }
    seen.add(r.id);
    if (r.taskIds?.length === 0) {
      coverage.withoutTasks++;
      continue;
    }
    if (!validSha(r.sha) || !validSha(r.baseSha)) {
      coverage.missingRefs++;
      continue;
    }
    const pr = String(r.pr),
      last = previous.get(pr);
    // A delayed GitHub rerun must not move a newer push's baseline backwards.
    const retry =
      (r.githubRerun && !!last) ||
      (last?.sha === r.sha && last.baseSha === r.baseSha);
    let tree;
    try {
      tree = retry && last ? last.tree : readTree(r.baseSha, r.sha);
    } catch (e) {
      if (
        !/bad object|bad revision|invalid symmetric difference|no merge base|unknown revision|not a valid object/i.test(
          String(e.stderr)
        )
      )
        throw e;
      coverage.unavailableDiff++;
      continue;
    }
    const paths = new Set([...tree.keys(), ...(last?.tree.keys() ?? [])]);
    const files = [...paths].filter((f) => tree.get(f) !== last?.tree.get(f));
    commits.push({
      sha: r.sha,
      parent: r.baseSha,
      pr,
      runId: r.id,
      date: r.startedAt,
      title: pr === 'branch' ? 'Branch commit' : 'PR #' + pr,
      retry,
      files,
      fullPaths: [...tree.keys()],
      allowed: r.taskIds ? new Set(r.taskIds) : undefined,
      retryMisses: retry ? new Set(r.misses ?? []) : undefined,
    });
    if (!retry) previous.set(pr, { sha: r.sha, baseSha: r.baseSha, tree });
  }
  if (!commits.length)
    throw new Error(
      'No replayable PR runs. Check the dates, task records and availability of the Git revisions. ' +
        JSON.stringify(coverage)
    );
  return {
    commits,
    coverage,
    skipped: 0,
    shallow: git('rev-parse', '--is-shallow-repository').trim() === 'true',
  };
}

export function restrictRun(result, run, regularTargets) {
  if (!run?.pr) return;
  for (const set of Object.values(result)) {
    for (const id of set)
      if (run.allowed && !run.allowed.has(id)) set.delete(id);
    for (const id of run.retryMisses ?? [])
      if (regularTargets.has(id) && (!run.allowed || run.allowed.has(id)))
        set.add(id);
  }
}

export function prTotals(rows, suites, durations) {
  return [...Map.groupBy(rows, (r) => r.pr)].map(([pr, group]) => {
    const result = {
      pr,
      runs: group.length,
      retries: group.filter((r) => r.retry).length,
      ...sum(group),
    };
    const ids = group.flatMap((r) => r.savedTasks);
    if (ids.every((id) => durations.has(id)))
      result.savedMs = Math.round(
        ids.reduce((n, id) => n + durations.get(id), 0)
      );
    const split = suiteResults(suites, group, durations)?.total;
    if (split)
      Object.assign(result, {
        allOrNothingShards: split.allOrNothing,
        fileBasedShards: split.fileBased,
        allOrNothingMs: split.allOrNothingMs,
        fileBasedMs: split.fileBasedMs,
      });
    return result;
  });
}
