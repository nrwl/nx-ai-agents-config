import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const rootDir = join(import.meta.dirname, '..');

const copies = [
  'skills',
  'generated/.agents/skills',
  'generated/.github/skills',
  'generated/.opencode/skills',
].map((dir) => join(dir, 'monitor-ci/scripts/ci-state-update.mjs'));

describe.each(copies)('%s', (script) => {
  const run = (...args) =>
    JSON.parse(
      execFileSync(process.execPath, [join(rootDir, script), ...args], {
        encoding: 'utf-8',
      })
    );

  it('counts valid attempts against the budget', () => {
    expect(
      run('gate', '--gate-type', 'local-fix', '--local-verify-count', '2')
    ).toMatchObject({ allowed: true, localVerifyCount: 3 });
    expect(
      run('gate', '--gate-type', 'local-fix', '--local-verify-count', '3')
    ).toMatchObject({ allowed: false });
    expect(run('gate', '--gate-type', 'local-fix')).toMatchObject({
      allowed: true,
      localVerifyCount: 1,
    });
    expect(
      run('cycle-check', '--code', 'failed', '--cycle-count', '1')
    ).toMatchObject({ cycleCount: 1, limitReached: false });
  });

  it.each([
    ['local-fix', '--local-verify-count', 'abc'],
    ['local-fix', '--local-verify-count', '-5'],
    ['local-fix', '--local-verify-count', '1.5'],
    ['local-fix', '--local-verify-count', '2x'],
    ['local-fix', '--local-verify-attempts', 'abc'],
    ['env-rerun', '--env-rerun-count', 'abc'],
    ['env-rerun', '--env-rerun-count', '-5'],
  ])('gate %s refuses %s %s', (gateType, flag, value) => {
    expect(run('gate', '--gate-type', gateType, flag, value)).toMatchObject({
      allowed: false,
    });
  });

  it.each([
    ['--cycle-count', 'abc'],
    ['--cycle-count', '-5'],
    ['--max-cycles', 'abc'],
  ])('cycle-check reaches the limit on %s %s', (flag, value) => {
    expect(run('cycle-check', '--code', 'failed', flag, value)).toMatchObject({
      limitReached: true,
    });
  });

  it('cycle-check does not turn an invalid env rerun count into a usable one', () => {
    const { envRerunCount } = run(
      'cycle-check',
      '--code',
      'environment_issue',
      '--env-rerun-count',
      '-5'
    );
    expect(
      run(
        'gate',
        '--gate-type',
        'env-rerun',
        '--env-rerun-count',
        String(envRerunCount)
      )
    ).toMatchObject({ allowed: false });
  });
});
