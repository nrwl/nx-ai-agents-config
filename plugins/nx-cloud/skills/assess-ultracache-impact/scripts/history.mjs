import { execFileSync } from 'node:child_process';
import path from 'node:path/posix';
import { parseModule, source } from './imports.mjs';
import { jsonConfig } from './workspace.mjs';

const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 128 * 1024 ** 2 });

export function history(since, head) {
  const log = git(
    'log',
    '--since=' + since,
    '--reverse',
    '--topo-order',
    '--format=%H%x09%P%x09%cI%x09%s',
    head
  ).trim();
  if (!log) throw new Error('No commits in the requested range');
  const commits = [];
  let skipped = 0;
  for (const line of log.split('\n')) {
    const [sha, parents, date, ...title] = line.split('\t');
    const parent = parents.split(' ')[0];
    // A root commit or the edge of a shallow clone has no warm parent.
    if (!parent) {
      skipped++;
      continue;
    }
    const files = git(
      'diff-tree',
      '--name-only',
      '-r',
      '-z',
      '--no-renames',
      parent,
      sha
    )
      .split('\0')
      .filter(Boolean);
    commits.push({ sha, parent, date, title: title.join(' '), files });
  }
  if (!commits.length)
    throw new Error(
      'No commits with parents to replay. Check the window and fetch more Git history if shallow.'
    );
  return {
    commits,
    skipped,
    shallow: git('rev-parse', '--is-shallow-repository').trim() === 'true',
  };
}

// Map historic package roots to their current Nx task ids.
export function moves(base, head) {
  const result = new Map();
  const parts = git(
    'diff',
    '-M',
    '--name-status',
    '-z',
    '--diff-filter=R',
    base,
    head,
    '--',
    ':(glob)**/package.json'
  ).split('\0');
  for (let i = 0; i < parts.length - 1; i += 3) {
    result.set(path.dirname(parts[i + 1]), path.dirname(parts[i + 2]));
  }
  return result;
}

// Resolve moved packages once per changed path. Both scenarios use the same files.
export function replayPaths(changed, filesAtHead, renamed) {
  const files = new Set();
  const unmatched = [];
  for (const file of changed) {
    let candidate = file;
    if (!filesAtHead.has(file)) {
      let dir = path.dirname(file);
      while (dir !== '.' && !renamed.has(dir)) dir = path.dirname(dir);
      if (renamed.has(dir))
        candidate = renamed.get(dir) + file.slice(dir.length);
    }
    if (filesAtHead.has(candidate)) files.add(candidate);
    else unmatched.push(file);
  }
  return { files: [...files], unmatched };
}

// Read blobs in batches. Git reports byte counts, so decode after slicing.
function* blobs(entries) {
  for (let start = 0; start < entries.length; start += 1000) {
    const batch = entries.slice(start, start + 1000);
    const data = execFileSync('git', ['cat-file', '--batch'], {
      input: batch.map(([, hash]) => hash + '\n').join(''),
      maxBuffer: 128 * 1024 ** 2,
    });
    let offset = 0;
    for (const [file, hash] of batch) {
      const end = data.indexOf(10, offset);
      const [id, type, size] = data.toString('ascii', offset, end).split(' ');
      if (id !== hash || type !== 'blob')
        throw new Error('Missing blob for ' + file);
      offset = end + 1 + Number(size);
      yield [file, data.toString('utf8', end + 1, offset)];
      offset++;
    }
  }
}

export function sourceTree(head, roots) {
  const files = new Set();
  const modules = new Map();
  const packages = new Map();
  const configs = new Map();
  const reads = [];
  for (const line of git('ls-tree', '-r', '-z', head).split('\0')) {
    if (!line) continue;
    const tab = line.indexOf('\t');
    const file = line.slice(tab + 1);
    if (line.startsWith('160000 ')) continue;
    files.add(file);
    if (
      ['tsconfig.base.json', 'tsconfig.json'].includes(file) ||
      (path.basename(file) === 'package.json' &&
        roots.has(path.dirname(file))) ||
      (source.test(file) &&
        !/(^|\/)(dist|node_modules|__fixtures__|coverage|out-tsc)\//.test(file))
    )
      reads.push([file, line.slice(0, tab).split(' ')[2]]);
  }
  for (const [file, text] of blobs(reads)) {
    if (source.test(file)) modules.set(file, parseModule(file, text));
    else if (file.startsWith('tsconfig'))
      configs.set(file, jsonConfig(file, text).compilerOptions ?? {});
    else packages.set(file, JSON.parse(text));
  }
  const compilerOptions = {
    ...configs.get('tsconfig.base.json'),
    ...configs.get('tsconfig.json'),
  };
  return { files, modules, packages, compilerOptions };
}
