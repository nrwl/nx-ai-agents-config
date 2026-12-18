import { writeFileSync } from 'node:fs';
import path from 'node:path';

const ratio = (a, b) => (b ? Number(((100 * a) / b).toFixed(2)) : null);

export function totals(opportunities, projectBased, fileBased) {
  const saved = projectBased - fileBased;
  return {
    opportunities,
    projectBased,
    fileBased,
    saved,
    reductionPct: ratio(saved, projectBased),
    projectHitRatePct: ratio(opportunities - projectBased, opportunities),
    fileHitRatePct: ratio(opportunities - fileBased, opportunities),
    gainPp: ratio(saved, opportunities),
  };
}

// Include skipped tasks in a separate denominator. A task outside the
// affected set is skipped, never also counted as a cache hit.
export function withSkips(row, total) {
  const skipped = total - row.opportunities;
  const projectHits = row.opportunities - row.projectBased;
  const fileHits = row.opportunities - row.fileBased;
  return {
    ...row,
    total,
    skipped,
    projectHits,
    fileHits,
    projectHitsAndSkips: projectHits + skipped,
    fileHitsAndSkips: fileHits + skipped,
    projectHitsAndSkipsPct: ratio(projectHits + skipped, total),
    fileHitsAndSkipsPct: ratio(fileHits + skipped, total),
    avoidedGainPp: ratio(row.saved, total),
  };
}

export function sum(items) {
  let n = 0,
    p = 0,
    f = 0;
  for (const row of items) {
    n += row.opportunities;
    p += row.projectBased;
    f += row.fileBased;
  }
  return totals(n, p, f);
}

// Use only actual task observations that can be paired to the replay. A hit's
// restore time is not the cost of executing the task. Learn from misses only.
export function observedCi(samples, rows, durations = new Map()) {
  if (!Array.isArray(samples))
    throw new Error('--ci expects a JSON array of task observations');
  const index = new Map(
    rows.map((r) => [
      r.sha,
      {
        candidates: new Set(r.candidates),
        saved: new Set(r.savedTasks),
        remaining: new Set(r.remainingTasks),
      },
    ])
  );
  const counts = { hit: 0, miss: 0, skipped: 0 };
  const tasks = new Map();
  let matched = 0,
    p = 0,
    f = 0;
  for (const { sha, taskId, status, durationMs } of samples) {
    if (
      !sha ||
      !taskId ||
      !Object.hasOwn(counts, status) ||
      (durationMs != null && (!Number.isFinite(durationMs) || durationMs < 0))
    )
      throw new Error(
        'Expected sha, taskId, status (hit, miss, skipped) and optional non-negative durationMs'
      );
    const row = index.get(sha);
    if (!row?.candidates.has(taskId)) continue;
    matched++;
    counts[status]++;
    const t = tasks.get(taskId) ?? { p: 0, f: 0, n: 0, ms: 0 };
    tasks.set(taskId, t);
    if (row.remaining.has(taskId)) {
      f++;
      t.f++;
    }
    if (row.remaining.has(taskId) || row.saved.has(taskId)) {
      p++;
      t.p++;
    }
    if (status === 'miss' && durationMs > 0) {
      t.n++;
      t.ms += durationMs;
    }
  }
  let projectMs = 0,
    fileMs = 0,
    timed = 0;
  for (const [taskId, t] of tasks) {
    if (!t.n) continue;
    if (!durations.has(taskId)) durations.set(taskId, t.ms / t.n);
    timed += t.p;
    projectMs += (t.p * t.ms) / t.n;
    fileMs += (t.f * t.ms) / t.n;
  }
  return {
    matched,
    unmatched: samples.length - matched,
    ...counts,
    observedHitRatePct: ratio(counts.hit, counts.hit + counts.miss),
    avoidedPct: ratio(counts.hit + counts.skipped, matched),
    modeled: totals(matched, p, f),
    timedProjectInvalidations: timed,
    modeledComputeMs: timed
      ? {
          projectBased: Math.round(projectMs),
          fileBased: Math.round(fileMs),
          saved: Math.round(projectMs - fileMs),
        }
      : null,
  };
}

// Apply the same mean successful miss duration to each execution of a task.
// Never value an unmeasured task at zero or extrapolate a partial total.
export function addTimings(summary, rows, targets, durations) {
  if (!durations.size) return;
  const totals = new Map(summary.targets.map((t) => [t.name, t]));
  const weighted = new Map();
  function add(group, taskId, saved) {
    const ms = durations.get(taskId);
    if (ms == null) return;
    const t = weighted.get(group) ?? { count: 0, baseline: 0, saved: 0 };
    t.count++;
    t.baseline += ms;
    if (saved) t.saved += ms;
    weighted.set(group, t);
  }
  for (const row of rows) {
    for (const [ids, saved] of [
      [row.savedTasks, true],
      [row.remainingTasks, false],
    ]) {
      for (const id of ids) {
        add(totals.get(targets.get(id)), id, saved);
        add(summary, id, saved);
      }
    }
  }
  for (const [group, t] of weighted) {
    group.timedExecutions = t.count;
    if (t.count !== group.projectBased) continue;
    group.projectComputeMs = Math.round(t.baseline);
    group.fileComputeMs = Math.round(t.baseline - t.saved);
    group.computeReductionPct = ratio(t.saved, t.baseline);
  }
}

const hasTimings = (s) => s.targets.some((r) => r.computeReductionPct != null);

export function topTargets(targets) {
  const byTime = targets.every(
    (t) => !t.projectBased || t.projectComputeMs != null
  );
  const rank = (t) => (byTime ? t.projectComputeMs ?? 0 : t.projectBased);
  const selected = [...targets]
    .sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name))
    .slice(0, 5);
  const total = withSkips(
    sum(selected),
    selected.reduce((n, t) => n + t.total, 0)
  );
  if (byTime && total.projectBased) {
    total.projectComputeMs = selected.reduce(
      (n, t) => n + (t.projectComputeMs ?? 0),
      0
    );
    total.fileComputeMs = selected.reduce(
      (n, t) => n + (t.fileComputeMs ?? 0),
      0
    );
    total.computeReductionPct = ratio(
      total.projectComputeMs - total.fileComputeMs,
      total.projectComputeMs
    );
  }
  return {
    rankedBy: byTime ? 'projectComputeMs' : 'projectBased',
    targets: selected,
    total,
  };
}

// Weight both workloads by total time, including regular targets beyond the top five.
export function combinedCompute(regular, suites) {
  const split = suites?.total;
  const baselineMs =
    (regular.projectBased ? regular.projectComputeMs : 0) +
    (split?.allOrNothing ? split.allOrNothingMs : 0);
  const fileBasedMs =
    (regular.projectBased ? regular.fileComputeMs : 0) +
    (split?.allOrNothing ? split.fileBasedMs : 0);
  if (!Number.isFinite(baselineMs) || !Number.isFinite(fileBasedMs))
    return null;
  const savedMs = baselineMs - fileBasedMs;
  return {
    baselineMs,
    fileBasedMs,
    savedMs,
    computeReductionPct: ratio(savedMs, baselineMs),
  };
}

function atomizedTable(a) {
  const timed = a.suites.some((r) => r.allOrNothingMs != null);
  const rows = [...a.suites, { ...a.total, name: '**Total**' }];
  const fmt = (count, ms) =>
    count +
    (count === 1 ? ' run' : ' runs') +
    (ms != null ? ' (' + (ms / 3600000).toFixed(2) + ' h)' : '');
  return [
    '## Atomized E2E and other split test suites',
    '',
    '| Suite | All or nothing | File-based atomized |',
    '|---|---:|---:|',
    ...rows.map(
      (r) =>
        '| ' +
        r.name.replaceAll('|', '\\|') +
        ' | ' +
        fmt(r.allOrNothing, r.allOrNothingMs) +
        ' | ' +
        fmt(r.fileBased, r.fileBasedMs) +
        ' |'
    ),
    '',
    'The project baseline counts the full affected suite once per change, even when every file hits. File-based mode follows each spec and its imports. Runs count individual shards.',
    ...(a.serverInputs?.total
      ? [
          'The replay uses supplied file mappings for ' +
            a.serverInputs.mapped +
            ' of ' +
            a.serverInputs.total +
            ' test and server pairs. Unmapped pairs use project dependencies.' +
            (a.serverInputs.mapped
              ? ' Incomplete mappings can overstate savings.'
              : ''),
        ]
      : []),
    ...(timed
      ? [
          'Hours use mean successful miss durations per shard and appear only with complete coverage.',
        ]
      : []),
    '',
  ];
}

export function report(s) {
  const top = s.top ?? topTargets(s.targets);
  const timed = hasTimings(top);
  const fmt = (x, unit) => (x == null ? '—' : x + unit);
  const avoided = (label, r) =>
    '| ' +
    [
      label.replaceAll('|', '\\|'),
      r.projectHitsAndSkips + ' (' + fmt(r.projectHitsAndSkipsPct, '%') + ')',
      r.fileHitsAndSkips + ' (' + fmt(r.fileHitsAndSkipsPct, '%') + ')',
      fmt(r.reductionPct, '%'),
      ...(timed ? [fmt(r.computeReductionPct, '%')] : []),
    ].join(' | ') +
    ' |';
  const pr = s.prCoverage;
  const result = [
    '# Estimated Ultracache impact',
    '',
    ...(s.combined?.computeReductionPct != null
      ? [
          '**Combined compute saved across all regular targets and split suites — ' +
            s.combined.computeReductionPct +
            '%**',
          '',
          'The baseline combines project-based regular tasks with all-or-nothing suites. File-based compute includes only the affected tasks and shards.',
          '',
        ]
      : [
          s.combined?.baselineMs === 0
            ? 'Combined compute savings are undefined because no baseline tasks executed.'
            : 'Combined compute savings require complete task and shard timings.',
          '',
        ]),
    s.commits +
      (s.prSource === 'branch'
        ? ' branch commits since '
        : pr
        ? ' PR pipeline attempts since '
        : ' commits since ') +
      s.since +
      (pr ? ' modeled with snapshot ' : ' reachable from ') +
      s.head.slice(0, 12) +
      '. ' +
      s.tasks +
      ' regular cacheable tasks in ' +
      s.projects +
      ' projects with tasks.',
    ...(pr && s.prSource !== 'branch'
      ? [
          'Across ' +
            pr.prs +
            (pr.prs === 1 ? ' PR, ' : ' PRs, ') +
            pr.retries +
            ' attempts repeated the same head and base. Of ' +
            pr.provided +
            ' records, ' +
            pr.withoutTasks +
            ' had no tracked tasks, ' +
            pr.missingRefs +
            ' lacked revisions, ' +
            pr.unavailableDiff +
            ' lacked a usable Git diff, ' +
            pr.duplicateIds +
            ' were duplicates and ' +
            pr.beforeWindow +
            ' predated the window.',
          'The first observed push is compared to its merge base. Later pushes use the difference between successive PR changes. Same-revision retries keep reported misses in both regular modes. Unobserved retries assume a warm cache.',
        ]
      : []),
    ...(s.prSource === 'branch'
      ? [
          'Git branch estimate. Each first-parent commit counts as one possible CI run. Actual pushes and retries are unknown.',
        ]
      : []),
    ...(s.prSource === 'github'
      ? [
          'GitHub Actions workflow ' +
            s.github.workflow +
            '. The window covers runs created in it, including reruns. ' +
            s.github.unlinked +
            ' attempts lacked a unique linked PR. Scheduled task IDs and retry misses are unknown. The linked base may have advanced.',
        ]
      : []),
    'Target selection uses ' +
      s.selection.source +
      (s.selection.names.length
        ? ' (' + s.selection.names.join(', ') + ')'
        : '') +
      '.',
    ...(s.ignore && Object.values(s.ignore).some((v) => v.length)
      ? [
          'Ignore patterns ' +
            JSON.stringify(s.ignore) +
            '. Removed ' +
            s.ignoredChanges +
            ' changes matching only excluded paths or projects.',
        ]
      : []),
    '',
    ...(top.targets.length
      ? [
          '## Regular targets by ' +
            (top.rankedBy === 'projectComputeMs'
              ? 'project-based compute'
              : 'project-based executions (incomplete timing data)'),
          '',
          'The two modes show modeled hits plus skips for the top ' +
            top.targets.length +
            ' targets. The total covers those rows only.',
          '',
          '| Target | Project-based | File-based | Fewer tasks executed (%) |' +
            (timed ? ' Less compute used (%) |' : ''),
          '|---|---:|---:|---:|' + (timed ? '---:|' : ''),
          ...top.targets.map((r) => avoided(r.name, r)),
          avoided('**Total**', top.total),
          '',
          'Fewer tasks executed divides avoided runs by project-based executions.',
          ...(timed
            ? [
                'Less compute used weights each task by its mean successful cache-miss duration. A dash means the baseline is zero or timing coverage is incomplete. The total requires timings for every modeled execution.',
              ]
            : []),
          '',
          'Each cacheable task counts once per replayed change. When available, recorded task IDs define the scheduled set. Otherwise the project-based task inputs determine the candidate set. Only combined hits plus skips are comparable across sources.',
          '',
        ]
      : []),
    ...(s.atomized ? atomizedTable(s.atomized) : []),
    'Each task is indexed by its configured inputs. Project mode includes matching transitive dependency files. File mode traces imports from the task’s own inputs to their definitions. Both ignore pure barrels as changes and use the same target input rules. Shared inputs and implicit dependencies can still invalidate tasks.',
    '',
    'The replay uses a single current Nx graph, file map and committed sources at HEAD. Actual scheduling, runtime reads, generated files, cache availability and environment changes can differ.',
    '',
    '## Coverage',
    '',
    s.unmatchedPaths +
      ' changed paths missing at HEAD. ' +
      s.ignoredBarrelChanges +
      ' pure barrel changes ignored. ' +
      s.unmappedPaths +
      ' changed paths outside Nx project ownership. ' +
      s.commitsWithoutCandidates +
      ' changes had no regular candidates.',
    s.unresolved +
      ' unresolved local or workspace references. ' +
      s.fallbackEdges +
      ' file-to-project edges retained without a precise destination. See details.json for paths.',
    ...s.warnings.map((w) => '- ' + w),
  ];
  if (s.probes.length)
    result.push(
      '',
      '## Single-file probes',
      '',
      ...s.probes.map(
        (p) =>
          '- ' +
          p.file +
          ' — ' +
          p.projectBased +
          ' project misses, ' +
          p.fileBased +
          ' file misses. Probes are separate from the totals.'
      )
    );
  if (s.ci) {
    const c = s.ci;
    result.push(
      '',
      '## Observed regular CI sample',
      '',
      c.matched +
        ' matched task records and ' +
        c.unmatched +
        ' unmatched. ' +
        c.hit +
        ' hits, ' +
        c.miss +
        ' misses and ' +
        c.skipped +
        ' skipped. Hit rate excluding skips was ' +
        fmt(c.observedHitRatePct, '%') +
        '. Counting skips as avoided work gives ' +
        fmt(c.avoidedPct, '%') +
        '.',
      'On the matched records the model estimates ' +
        c.modeled.projectBased +
        ' project misses and ' +
        c.modeled.fileBased +
        ' file misses.'
    );
    if (c.modeledComputeMs)
      result.push(
        'Using mean measured miss duration per task covers ' +
          c.timedProjectInvalidations +
          ' of ' +
          c.modeled.projectBased +
          ' project misses. Estimated compute saved on this subset is ' +
          (c.modeledComputeMs.saved / 1000).toFixed(1) +
          ' task-seconds.'
      );
  }
  if (s.atomizedCi)
    result.push(
      '',
      'Observed atomized CI sample included ' +
        s.atomizedCi.matched +
        ' matched records and ' +
        s.atomizedCi.unmatched +
        ' unmatched records.'
    );
  return result.join('\n') + '\n';
}

export function writeResults(
  out,
  summary,
  rows,
  libraries,
  unresolved,
  { fallback, outsideGraph, suites, prs, ignoredChanges }
) {
  const write = (file, contents) =>
    writeFileSync(path.join(out, file), contents);
  function csv(file, items, columns) {
    const quote = (x) =>
      typeof x === 'string' ? '"' + x.replaceAll('"', '""') + '"' : x;
    write(
      file,
      [
        columns.join(','),
        ...items.map((item) =>
          columns.map((key) => quote(item[key])).join(',')
        ),
      ].join('\n') + '\n'
    );
  }
  const metrics = Object.keys(withSkips(totals(0, 0, 0), 0));
  if (prs)
    csv('prs.csv', prs, [
      'pr',
      'runs',
      'retries',
      'projectBased',
      'fileBased',
      'saved',
      'reductionPct',
      'savedMs',
      'allOrNothingShards',
      'fileBasedShards',
      'allOrNothingMs',
      'fileBasedMs',
    ]);
  csv(prs ? 'pr-runs.csv' : 'commits.csv', rows, [
    ...(prs ? ['pr', 'runId', 'baseSha', 'retry'] : []),
    'sha',
    'date',
    'title',
    'fileCount',
    'matchedFiles',
    ...metrics,
  ]);
  csv('targets.csv', summary.targets, [
    'name',
    ...metrics,
    ...(hasTimings(summary)
      ? [
          'timedExecutions',
          'projectComputeMs',
          'fileComputeMs',
          'computeReductionPct',
        ]
      : []),
  ]);
  if (summary.atomized)
    csv('atomized.csv', summary.atomized.suites, [
      'name',
      'shards',
      'activeCommits',
      'allOrNothing',
      'fileBased',
      'fewerTasksPct',
      ...(summary.atomized.suites.some((r) => r.lessComputePct != null)
        ? ['allOrNothingMs', 'fileBasedMs', 'lessComputePct']
        : []),
    ]);
  csv('libraries.csv', libraries, ['name', ...Object.keys(totals(0, 0, 0))]);
  write(
    'details.json',
    JSON.stringify(
      {
        summary,
        prs,
        ignoredChanges,
        suites,
        outsideGraph: [...outsideGraph].sort(),
        unresolved: [...unresolved].sort(),
        fallback: [...fallback].map(([project, files]) => ({
          project,
          files: [...files],
        })),
        libraries,
        rows,
      },
      null,
      2
    ) + '\n'
  );
  write('report.md', report(summary));
}
