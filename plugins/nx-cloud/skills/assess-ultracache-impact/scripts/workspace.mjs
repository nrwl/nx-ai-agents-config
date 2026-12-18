// The installed skill is outside the workspace's node_modules resolution tree.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const local = createRequire(path.resolve('package.json'));
const nxPackage = local.resolve('nx/package.json');
export const ts = local('typescript');
export const { Minimatch } = createRequire(nxPackage)('minimatch');

export function jsonConfig(file, text = readFileSync(file, 'utf8')) {
  const { config, error } = ts.parseConfigFileTextToJson(file, text);
  if (error)
    throw new Error(
      file + ' — ' + ts.flattenDiagnosticMessageText(error.messageText, '\n')
    );
  return config;
}

const targetName = /^[a-zA-Z0-9_][a-zA-Z0-9_.:-]*$/;

export function discoverTargets(targets) {
  if (targets !== undefined) {
    const names = targets.split(',').map((t) => t.trim());
    if (!names.every((t) => targetName.test(t)))
      throw new Error('Expected --targets build,test,lint or similar');
    return { source: '--targets', names: [...new Set(names)] };
  }
  // Recognize literal lists only. Never execute a workflow or expand shell expressions.
  const names = new Set();
  for (const dir of ['.nx/workflows', '.github/workflows']) {
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))) {
      for (const line of readFileSync(path.join(dir, file), 'utf8').split(
        /\r?\n/
      )) {
        if (line.trim().startsWith('#')) continue;
        const list = line.match(
          /\bnx\s+(?:affected|run-many)\b.*?\s(?:-t|--targets?)(?:=|\s+)(.+)/
        )?.[1];
        if (!list) continue;
        for (const t of list.replaceAll(/["']/g, '').split(/[\s,]+/)) {
          if (!targetName.test(t)) break;
          names.add(t);
        }
      }
    }
  }
  return names.size
    ? { source: 'workflow', names: [...names] }
    : {
        source: 'common targets',
        names: [
          'build',
          'test',
          'lint',
          'typecheck',
          'type-check',
          'e2e',
          'e2e-ci',
        ],
      };
}

export function taskGraph(file, targets) {
  const bin = local(nxPackage).bin;
  const cli = path.resolve(
    path.dirname(nxPackage),
    typeof bin === 'string' ? bin : bin.nx
  );
  execFileSync(
    process.execPath,
    [cli, 'run-many', '-t', ...targets, '--graph=' + path.resolve(file)],
    {
      env: {
        ...process.env,
        NX_DAEMON: 'false',
        NX_NO_CLOUD: 'true',
        NX_INTERACTIVE: 'false',
      },
      stdio: ['ignore', 2, 2],
    }
  );
}
