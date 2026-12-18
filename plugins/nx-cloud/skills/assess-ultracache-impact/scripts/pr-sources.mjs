import { execFileSync } from 'node:child_process';

const git = (...args) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 ** 2,
  }).trim();

// With no pipeline feed, estimate one push per first-parent commit on this branch.
// Preserve ancestry order even when commit timestamps are out of order.
export function branchRuns(base, since) {
  const baseSha = git(
    'rev-parse',
    '--verify',
    '--end-of-options',
    base + '^{commit}'
  );
  const range = git('merge-base', baseSha, 'HEAD') + '..HEAD';
  const log = git(
    'log',
    '--first-parent',
    '--reverse',
    '--since=' + since,
    '--format=%H %cI',
    range
  );
  if (!log)
    throw new Error(
      'No branch commits to replay. Check --pr-base and --since.'
    );
  return log.split('\n').map((line) => {
    const [sha, startedAt] = line.split(' ');
    return { id: sha, pr: 'branch', sha, baseSha, startedAt };
  });
}

function api(endpoint) {
  return JSON.parse(
    execFileSync('gh', ['api', endpoint], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 ** 2,
    })
  );
}

// Select one CI workflow so ancillary checks do not multiply every push.
export function githubRuns(workflow, since, request = api) {
  if (!/^(?:[\w.-]+\.ya?ml|\d+)$/.test(workflow))
    throw new Error('Pass a GitHub Actions workflow filename or numeric ID.');
  const start = new Date(
    Number(git('rev-parse', '--since=' + since).split('=')[1]) * 1000
  )
    .toISOString()
    .replace('.000Z', 'Z');
  const root = 'repos/{owner}/{repo}/actions';
  const query =
    root +
    '/workflows/' +
    workflow +
    '/runs?event=pull_request&per_page=100&created=' +
    encodeURIComponent('>=' + start);
  const attempts = [];
  const github = { workflow, unlinked: 0 };
  let count = 0;
  for (let page = 1; ; page++) {
    const { workflow_runs: runs, total_count: total } = request(
      query + '&page=' + page
    );
    if (total > 1000)
      throw new Error(
        'More than 1,000 workflow runs. Shorten --since or use --pr-runs with a complete export.'
      );
    for (const r of runs) {
      const n = r.run_attempt ?? 1;
      if (r.pull_requests?.length !== 1) {
        github.unlinked += n;
        continue;
      }
      const [pr] = r.pull_requests;
      // Linked pull_requests[].head can point at a later push. Only the run's head is historical.
      for (let i = 1; i <= n; i++) {
        const run =
          i === 1 ? r : request(root + '/runs/' + r.id + '/attempts/' + i);
        attempts.push({
          githubRerun: i > 1,
          id: r.id + '-' + i,
          pr: pr.number,
          sha: r.head_sha,
          baseSha: pr.base?.sha,
          startedAt: i === 1 ? r.created_at : run.run_started_at,
        });
      }
    }
    count += runs.length;
    if (count >= total) break;
    if (!runs.length || page >= 10)
      throw new Error(
        'Incomplete GitHub workflow history. Narrow --since or supply --pr-runs.'
      );
  }
  if (!attempts.length)
    throw new Error(
      'No linked pull_request runs in this workflow and window (' +
        github.unlinked +
        ' unlinked attempts). Use --pr-runs for other CI providers or --pr-base for a local branch.'
    );
  return { attempts, github };
}
