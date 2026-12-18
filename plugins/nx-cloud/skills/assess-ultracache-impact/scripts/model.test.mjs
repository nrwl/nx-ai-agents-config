import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replayPaths } from './history.mjs';
import { importGraphs, parseModule } from './imports.mjs';
import { workspace } from './model.mjs';
import { taskIndex } from './task-index.mjs';

function fixture(extra = {}, options = {}) {
  const entries = {
    'ui/index.ts': "export * from './controls'; export * from './modal';",
    'ui/controls.ts': "export { Button as Primary } from './button.js';",
    'ui/button.ts': 'export const Button = 1;',
    'ui/modal.ts': 'export const Modal = 1;',
    'ui/button.spec.ts': "import { Button } from './button';",
    'form/submit.ts':
      "import { Primary as Button } from '@demo/ui'; export const Submit = Button;",
    'form/other.ts': 'export const Other = 1;',
    'dialog/dialog.ts': "import { Modal } from '@demo/ui';",
    'app/app.ts': "import { Submit } from '@demo/form/submit';",
    'other/app.ts': "import { Other } from '@demo/form/other';",
    ...extra,
  };
  const filePath = (file) =>
    file.startsWith('root/') ? file.slice(5) : 'libs/' + file;
  const files = Object.fromEntries(
    Object.entries(entries).map(([file, text]) => [filePath(file), text])
  );
  const nodes = {},
    tasks = {},
    packages = new Map();
  for (const name of new Set(
    Object.keys(entries).map((f) => f.split('/')[0])
  )) {
    const root = name === 'root' ? '.' : 'libs/' + name;
    packages.set(root + '/package.json', {
      name: '@demo/' + name,
      exports: { '.': './index.ts', './*': './*.ts' },
    });
    const target = { target: 'testjs', project: name };
    tasks[name] = { id: name, target, cache: true };
    nodes[name] = {
      name,
      type: 'lib',
      data: {
        root,
        targets: { testjs: { inputs: ['default', '^production'] } },
      },
    };
  }
  const edges = {
    form: ['ui'],
    dialog: ['ui'],
    app: ['form'],
    other: ['form'],
    lazy: ['ui'],
    ns: ['ui'],
    ...options.edges,
  };
  const dependencies = Object.fromEntries(
    Object.keys(nodes).map((name) => [
      name,
      (edges[name] ?? []).map((target) => ({ target, type: 'static' })),
    ])
  );
  const projectFileMap = {};
  for (const key of Object.keys(entries)) {
    const file = filePath(key);
    (projectFileMap[key.split('/')[0]] ??= []).push({
      file,
      deps: options.deps?.[key],
    });
  }
  const plan = { graph: { nodes, dependencies }, tasks: { tasks } };
  const ws = workspace(
    plan,
    {
      default: ['{projectRoot}/**/*'],
      production: ['default', '!{projectRoot}/**/*.spec.ts'],
    },
    { projectFileMap }
  );
  const modules = new Map(
    Object.entries(files).map(([f, s]) => [f, parseModule(f, s)])
  );
  const warnings = new Set();
  const graph = importGraphs(
    {
      files: new Set(modules.keys()),
      packages,
      modules,
      compilerOptions: options.compilerOptions,
    },
    ws,
    warnings
  );
  assert.deepEqual([...warnings], []);
  const paths = new Set(modules.keys());
  const replay = taskIndex(plan, ws, graph, paths, paths, ws.targets);
  return (changed) => {
    const { projectBased, fileBased } = replay(changed.map(filePath));
    return {
      projectBased: [...projectBased].sort(),
      fileBased: [...fileBased].sort(),
    };
  };
}

test('both scenarios use the same current paths, deduplicating moves and reporting missing files', () => {
  const button = 'libs/ui/button.ts';
  const { files, unmatched } = replayPaths(
    ['libs/controls/button.ts', button, 'libs/controls/deleted.ts'],
    new Set([button]),
    new Map([['libs/controls', 'libs/ui']])
  );
  assert.deepEqual(files, [button]);
  assert.deepEqual(unmatched, ['libs/controls/deleted.ts']);
  assert.deepEqual(fixture()([]), { projectBased: [], fileBased: [] });
});

test('the project graph applies to root projects too, and direct use remains file specific', () => {
  const run = fixture(
    {
      'root/common.ts': 'export const config = 1;',
      'root/unrelated.ts': 'export const unrelated = 2;',
      'dialog/setup.ts': "import { config } from '../../common';",
    },
    { edges: { dialog: ['ui', 'root'] } }
  );
  assert.deepEqual(run(['root/unrelated.ts']).projectBased, ['dialog', 'root']);
  assert.deepEqual(run(['root/unrelated.ts']).fileBased, ['root']);
  assert.deepEqual(run(['root/common.ts']).fileBased, ['dialog', 'root']);
});

test('named imports bypass nested barrels and follow only the imported file through consumers', () => {
  const run = fixture();
  assert.deepEqual(run(['ui/button.ts']), {
    projectBased: ['app', 'dialog', 'form', 'other', 'ui'],
    fileBased: ['app', 'form', 'ui'],
  });
  assert.deepEqual(run(['ui/modal.ts']).fileBased, ['dialog', 'ui']);
});

test('the project graph sees the dependency even with a direct subpath', () => {
  const run = fixture({
    'dialog/dialog.ts': "import { Modal } from '@demo/ui/modal';",
  });
  const result = run(['ui/button.ts']);
  assert.ok(result.projectBased.includes('dialog'));
  assert.ok(!result.fileBased.includes('dialog'));
});

test('a test-only change stays local and multi-file changes count each task once', () => {
  const run = fixture();
  assert.deepEqual(run(['ui/button.spec.ts']), {
    projectBased: ['ui'],
    fileBased: ['ui'],
  });
  const all = ['app', 'dialog', 'form', 'other', 'ui'];
  assert.deepEqual(run(['ui/button.ts', 'form/other.ts', 'ui/modal.ts']), {
    projectBased: all,
    fileBased: all,
  });
});

test('a test importing production code does not invalidate users of its library', () => {
  const run = fixture({
    'form/auth.spec.ts': "import { Modal } from '@demo/ui';",
  });
  assert.deepEqual(run(['ui/modal.ts']).fileBased, ['dialog', 'form', 'ui']);
});

test('literal dynamic imports and namespaces retain the whole module and cycles terminate', () => {
  const run = fixture({
    'lazy/index.ts': "export const get = () => import('@demo/ui');",
    'ns/index.ts': "import * as UI from '@demo/ui';",
    'ui/controls.ts':
      "export * from './index'; export { Button as Primary } from './button';",
  });
  assert.deepEqual(run(['ui/button.ts']).fileBased, [
    'app',
    'form',
    'lazy',
    'ns',
    'ui',
  ]);
});

test('a project dependency without an import path affects project mode only', () => {
  const run = fixture(
    { 'docs/file.ts': 'export const x=0;' },
    { edges: { docs: ['ui'] } }
  );
  const result = run(['ui/button.ts']);
  assert.ok(result.projectBased.includes('docs'));
  assert.ok(!result.fileBased.includes('docs'));
});

test('pure barrels are ignored as changes in both modes, including imported bindings', () => {
  const run = fixture({
    'ui/controls.ts':
      "import { Button as B } from './button'; export { B as Primary };",
  });
  assert.deepEqual(run(['ui/index.ts', 'ui/controls.ts']), {
    projectBased: [],
    fileBased: [],
  });
  assert.deepEqual(run(['ui/button.ts']).fileBased, ['app', 'form', 'ui']);
  assert.deepEqual(run(['ui/modal.ts']).fileBased, ['dialog', 'ui']);
});

test('a mixed index with its own implementation is not a pure barrel', () => {
  const run = fixture({
    'ui/index.ts': "export * from './controls'; export const Modal = 1;",
  });
  assert.deepEqual(run(['ui/index.ts']).fileBased, ['dialog', 'ui']);
});

test('file map tuples retain a dependency if an import cannot be refined', () => {
  const run = fixture(
    { 'docs/file.ts': 'export const x=0;' },
    {
      edges: { docs: ['ui'] },
      deps: { 'docs/file.ts': [['docs', 'ui', 'dynamic']] },
    }
  );
  assert.ok(run(['ui/button.ts']).fileBased.includes('docs'));
});

test('a resolved tsconfig alias refines a coarse file-map edge', () => {
  const run = fixture(
    { 'dialog/dialog.ts': "import { Modal } from '@lib/ui';" },
    {
      compilerOptions: { paths: { '@lib/*': ['libs/*/index.ts'] } },
      deps: { 'dialog/dialog.ts': [['ui', 'static']] },
    }
  );
  assert.ok(!run(['ui/button.ts']).fileBased.includes('dialog'));
  assert.ok(run(['ui/modal.ts']).fileBased.includes('dialog'));
});

test('literal require.resolve retains the individual file path', () => {
  const run = fixture(
    {
      'dialog/dialog.ts':
        "const entry = require.resolve('@demo/ui/modal'); require(entry);",
    },
    { deps: { 'dialog/dialog.ts': ['ui'] } }
  );
  assert.ok(!run(['ui/button.ts']).fileBased.includes('dialog'));
  assert.ok(run(['ui/modal.ts']).fileBased.includes('dialog'));
});

test('explicit target patterns remove prerequisites and shards while keeping mixed projects', () => {
  const targets = {
    'worker:assemble': {},
    'worker:check--src/spec.ts': {},
    build: {},
    check: {},
    test: {},
  };
  const tasks = Object.fromEntries(
    Object.keys(targets).map((target) => [
      target,
      { id: target, target: { project: 'lib', target }, cache: true },
    ])
  );
  const ws = workspace(
    {
      graph: {
        nodes: {
          lib: { name: 'lib', type: 'lib', data: { root: 'lib', targets } },
        },
      },
      tasks: { tasks },
    },
    {},
    { projectFileMap: { lib: [{ file: 'lib/src.ts' }] } },
    { targets: ['worker:*', 'build', 'check'] }
  );
  assert.deepEqual([...ws.targets.keys()], ['test']);
  assert.equal(ws.ignoredProjects.size, 0);
});
