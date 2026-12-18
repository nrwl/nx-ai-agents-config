import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workspace } from './model.mjs';
import { taskIndex } from './task-index.mjs';

function fixture(split = []) {
  const projectFileMap = {
    ui: ['button.ts', 'other.ts', 'helper.spec.ts', 'index.ts'],
    app: ['main.ts'],
  };
  const nodes = {},
    tasks = {},
    files = new Set(['global.json']);
  for (const p of Object.keys(projectFileMap)) {
    projectFileMap[p] = projectFileMap[p].map((name) => {
      const file = p + '/' + name;
      files.add(file);
      return { file };
    });
    const targets =
      p === 'ui'
        ? { build: { inputs: ['default'] } }
        : {
            test: { inputs: ['default', '^production', '^helpers'] },
            build: {
              inputs: [
                'default',
                '^production',
                { dependentTasksOutputFiles: '**/*' },
              ],
            },
            lint: { inputs: ['default', '{workspaceRoot}/global.json'] },
          };
    nodes[p] = { name: p, data: { root: p, targets } };
    for (const target of Object.keys(targets)) {
      const id = p + ':' + target;
      tasks[id] = { id, cache: true, target: { project: p, target } };
    }
  }
  const plan = {
    graph: { nodes, dependencies: { app: [{ target: 'ui' }] } },
    tasks: {
      tasks,
      dependencies: {
        'app:build': [{ id: 'ui:build' }],
        'app:lint': ['ui:build'],
      },
    },
  };
  const ws = workspace(
    plan,
    {
      production: ['default', '!{projectRoot}/**/*.spec.ts'],
      helpers: ['{projectRoot}/helper.spec.ts'],
    },
    { projectFileMap }
  );
  const direct = new Map(
    ['ui/button.ts', 'ui/helper.spec.ts'].map((f) => [
      f,
      new Set(['app/main.ts']),
    ])
  );
  return taskIndex(
    plan,
    ws,
    { direct, barrels: new Set(['ui/index.ts']), fallback: new Map() },
    files,
    files,
    new Set([...ws.targets.keys()].filter((id) => !split.includes(id)))
  );
}
test('index split project inputs separately without charging them as regular tasks', () => {
  const replay = fixture(['app:test', 'app:lint']);
  const result = replay(['ui/other.ts']);
  assert.deepEqual(result.projectShards, new Set(['app:test']));
  assert.deepEqual(result.projectBased, new Set(['ui:build', 'app:build']));
  assert.deepEqual(result.fileBased, new Set(['ui:build']));
  assert.deepEqual(
    replay(['global.json']).projectShards,
    new Set(['app:lint'])
  );
  assert.deepEqual(
    replay(['app/main.ts']).projectShards,
    new Set(['app:lint', 'app:test'])
  );
  assert.deepEqual(replay(['ui/index.ts']).projectShards, new Set());
});
test('dependency inputs select specific tasks and trace imports through a shared library', () => {
  const replay = fixture();
  assert.deepEqual(replay(['ui/other.ts']).fileBased, new Set(['ui:build']));
  assert.deepEqual(
    replay(['ui/other.ts']).projectBased,
    new Set(['ui:build', 'app:test', 'app:build'])
  );
  assert.deepEqual(
    replay(['ui/button.ts', 'ui/button.ts']).fileBased,
    new Set(['ui:build', 'app:test', 'app:build'])
  );
  assert.deepEqual(replay(['ui/index.ts']).projectBased, new Set());
});
test('explicit dependency test helpers and shared workspace inputs bypass production filtering', () => {
  const replay = fixture();
  assert.deepEqual(
    replay(['ui/helper.spec.ts']).fileBased,
    new Set(['ui:build', 'app:test'])
  );
  assert.deepEqual(replay(['global.json']).fileBased, new Set(['app:lint']));
});
test('output sensitivity follows output readers only, not every ordering dependency', () => {
  assert.deepEqual(
    fixture()(['ui/other.ts'], true).fileBased,
    new Set(['ui:build', 'app:build'])
  );
});
