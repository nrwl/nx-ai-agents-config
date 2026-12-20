import { afterEach, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import ts from 'typescript';

const script = join(
  import.meta.dirname,
  '../plugins/nx-cloud/skills/debarrel/scripts/debarrel.mjs'
);
let root;
const read = (name) => readFileSync(join(root, name), 'utf8');
function fixture(files) {
  root = mkdtempSync(join(import.meta.dirname, 'debarrel-'));
  execFileSync('git', ['init', '--quiet'], { cwd: root });
  for (const [name, contents] of Object.entries(files)) {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contents);
  }
}
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});
function run(...args) {
  const proc = spawnSync(
    process.execPath,
    [script, '--root', root, '--json', ...args],
    { encoding: 'utf8' }
  );
  expect(proc.stderr).toBe('');
  const result = JSON.parse(proc.stdout);
  expect(proc.status).toBe(result.blocked.length ? 1 : 0);
  return result;
}
function check(...files) {
  const program = ts.createProgram(
    files.map((f) => join(root, f)),
    {
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      skipLibCheck: true,
      types: [],
      noEmit: true,
      strict: true,
      verbatimModuleSyntax: true,
    }
  );
  const diagnostics = ts.getPreEmitDiagnostics(program);
  expect(
    diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'))
  ).toEqual([]);
}
it('previews grouped direct imports through aliases, stars and import-then-export forwarding', () => {
  const before =
    "// header\r\nimport { first, User as U, type Id, Old, next } from './models'; // use these\r\nexport const result: Id = first + next + Old + new U().id;\r\n";
  fixture({
    'models/index.ts':
      "export * from './other'; export { default as User } from './user'; export type { Id } from './id';",
    'models/other.ts':
      "import { value as v } from './numbers'; export { v as Old }; export { first, next } from './numbers';",
    'models/numbers.ts': 'export const value = 1, first = 2, next = 3;',
    'models/user.ts': 'export default class User { id = 1; }',
    'models/id.ts': 'export type Id = number;',
    'consumer.ts': before,
  });
  const preview = run();
  expect(preview.changes).toHaveLength(1);
  expect(read('consumer.ts')).toBe(before);
  run('--write');
  expect(read('consumer.ts')).toBe(
    "// header\r\nimport { first, value as Old, next } from './models/numbers';\r\nimport U from './models/user';\r\nimport type { Id } from './models/id'; // use these\r\nexport const result: Id = first + next + Old + new U().id;\r\n"
  );
  check('consumer.ts');
  expect(run().summary.imports).toBe(0);
  expect(existsSync(join(root, 'models/index.ts'))).toBe(true);
});
it('uses inherited TS paths and preserves type-only and default aliases', () => {
  fixture({
    'tsconfig.base.json': JSON.stringify({
      compilerOptions: {
        paths: { '@store': ['./lib/index.ts'], '@store/*': ['./lib/*'] },
      },
    }),
    'tsconfig.json': '{"extends":"./tsconfig.base.json"}',
    'lib/index.ts':
      "export { item as default } from './item'; export type * from './types';",
    'lib/item.ts': 'export const item = 3;',
    'lib/types.ts': 'export interface Product { price: number }',
    'a.ts':
      'import sku from "@store"\nimport type { Product as T } from "@store"\n',
    'b.ts': "import sku from '@store'",
  });
  run('--write', 'a.ts');
  expect(read('a.ts')).toBe(
    'import { item as sku } from "@store/item"\nimport type { Product as T } from "@store/types"\n'
  );
  expect(read('b.ts')).toBe("import sku from '@store'");
});
it('keeps runtime extensions and explicit TS extensions and rewrites non-index barrels', () => {
  fixture({
    'things.ts': "export {foo} from './foo.js';",
    'foo.ts': 'export const foo=2;',
    'a.ts':
      "import {foo as myFoo} from './things.js';\nimport {foo} from './things.ts';",
    'view.tsx': "import {foo} from './things';",
    'index.mjs': "export {default} from './a.mjs';",
    'a.mjs': 'export default 17;',
    'main.mjs':
      "import answer from './index.mjs'; console.log(String(answer));",
  });
  run('--write');
  expect(read('a.ts')).toBe(
    "import { foo as myFoo } from './foo.js';\nimport { foo } from './foo.ts';"
  );
  expect(read('view.tsx')).toContain("from './foo'");
  expect(read('main.mjs')).toContain("from './a.mjs'");
  expect(
    execFileSync(process.execPath, ['main.mjs'], {
      cwd: root,
      encoding: 'utf8',
    })
  ).toBe('17\n');
});
it('leaves ambiguous stars, cycles, side effects, comments and unsupported statements intact', () => {
  const input = [
    "import { x } from './conflict';",
    "import { x as y } from './loop';",
    "import { x as z } from './effects';",
    "import { x as w } from './mixed';",
    "import { x as q, missing } from './safe';",
    "import * as all from './safe';",
    "import './safe';",
    "import { /* keep */ x as p } from './safe';",
    "const deferred = import('./safe');",
    "const cjs = require('./safe');",
  ].join('\n');
  fixture({
    'a.ts': 'export const x = 1;',
    'b.ts': 'export const x = 2;',
    'conflict.ts': "export * from './a'; export * from './b';",
    'loop.ts': "export * from './loop2';",
    'loop2.ts': "export * from './loop';",
    'effects.ts': "export * from './a'; export * from './init';",
    'init.ts': "console.log('initialize'); export const k=5;",
    'mixed.ts': "import './init'; export * from './a';",
    'safe.ts': "export * from './a';",
    'main.ts': input,
  });
  expect(run('--write').changes).toHaveLength(0);
  expect(read('main.ts')).toBe(input);
  expect(run('--assume-side-effect-free').changes).toHaveLength(1);
});
it('refuses to bypass a package entry point via a private relative import', () => {
  fixture({
    'tsconfig.json':
      '{"compilerOptions":{"paths":{"@pkg":["./pkg/src/index.ts"]}}}',
    'pkg/package.json': '{"name":"@pkg","exports":"./src/index.ts"}',
    'pkg/src/index.ts': "export * from './inner';",
    'pkg/src/inner.ts': 'export const x=1;',
    'a.ts': "import {x} from '@pkg';",
  });
  const r = run('--write', '--remove', 'pkg/src/index.ts');
  expect(r.blocked.length).toBeGreaterThan(0);
  expect(r.changes).toHaveLength(0);
  expect(read('a.ts')).toBe("import {x} from '@pkg';");
});
it('checks the whole workspace before removing a private barrel or writing any files', () => {
  const input = "import {x} from './inner';";
  fixture({
    'inner/index.ts': "export * from './x';",
    'inner/x.ts': 'export const x=1;',
    'a.ts': input,
    'other.ts': "const mod = import('./inner');",
  });
  const args = ['--write', '--remove', 'inner/index.ts', 'a.ts'];
  expect(run(...args).blocked.join(' ')).toContain('other.ts');
  expect(read('a.ts')).toBe(input);
  writeFileSync(join(root, 'other.ts'), '');
  expect(run('--remove', 'inner/index.ts').blocked).toEqual([]);
  expect(existsSync(join(root, 'inner/index.ts'))).toBe(true);
  expect(run(...args).blocked).toEqual([]);
  expect(read('a.ts')).toBe("import { x } from './inner/x';");
  expect(existsSync(join(root, 'inner/index.ts'))).toBe(false);
  check('a.ts');
});
it('checks declaration files, project configuration and re-export consumers before deletion', () => {
  fixture({
    'helpers/index.ts': "export { a } from './one';",
    'helpers/one.ts': 'export const a=1;',
    'consumer.d.ts': "export { a } from './helpers';",
    'outside.ts': "export * from './helpers';",
    'tsconfig.base.json':
      '{"compilerOptions":{"paths":{"@tools":["./helpers/index.ts"]}}}',
    'consumer.ts': "import {a} from './helpers';",
  });
  const r = run('--remove', 'helpers/index.ts', '--write');
  expect(r.blocked.join('\n')).toContain('consumer.d.ts');
  expect(r.blocked.join('\n')).toContain('tsconfig.base.json');
  expect(r.blocked.join('\n')).toContain('outside.ts');
  expect(r.summary.removed).toBe(0);
  expect(read('consumer.ts')).toBe("import {a} from './helpers';");
});
it('protects non-index entry points listed in workspace configuration', () => {
  const config =
    '{"projects":{"client":{"architect":{"build":{"options":{"main":"api.ts"}}}}}}';
  fixture({
    'api.ts': "export { widget } from './widget';",
    'widget.ts': 'export const widget = 42;',
    'workspace.json': config,
    'angular.json': config,
    'nx.json': '{"namedInputs":{"publicApi":["{workspaceRoot}/api.ts"]}}',
  });
  const result = run('--write', '--remove', 'api.ts');
  for (const file of ['workspace.json', 'angular.json', 'nx.json'])
    expect(result.blocked).toContain(file + ' still references api.ts');
  expect(existsSync(join(root, 'api.ts'))).toBe(true);
});

it('preserves barrel evaluation if a re-exported class has an effectful static initializer', () => {
  fixture({
    'index.ts': "export {unused} from './init';export {a} from './one';",
    'one.ts': 'export const a=1;',
    'init.ts': 'export class unused {static effect = register()}',
    'a.ts': "import {a} from './index';",
  });
  expect(run('--write').changes).toEqual([]);
  expect(read('a.ts')).toBe("import {a} from './index';");
});
it('keeps mocks effective even when their tests are outside the requested scope', () => {
  fixture({
    'lib/index.ts': "export { load } from './client';",
    'lib/client.ts': 'export function load() {}',
    'a.ts': "import {load} from './lib';",
    'a.spec.ts': "vi.mock(import('./lib'), () => ({ load: vi.fn() }))",
  });
  expect(run('--write', 'a.ts').changes).toEqual([]);
  writeFileSync(join(root, 'a.spec.ts'), "jest.mock('./lib');");
  expect(run('--write', 'a.ts').skipped[0].reason).toMatch(/mocked/);
  expect(read('a.ts')).toBe("import {load} from './lib';");
});
it('uses the ESM condition and adds runtime extensions for NodeNext path aliases', () => {
  fixture({
    'package.json': '{"type":"module"}',
    'tsconfig.json':
      '{"compilerOptions":{"module":"NodeNext","moduleResolution":"NodeNext","paths":{"@models":["./models/index.ts"]}}}',
    'models/index.ts': "export { load } from './client.js';",
    'models/client.ts': 'export function load() {}',
    'a.ts': "import {load} from '@models';",
  });
  run('--write');
  expect(read('a.ts')).toBe("import { load } from './models/client.js';");
});
it('promotes type re-exports without introducing runtime imports and keeps overloads', () => {
  fixture({
    'model/index.ts':
      "export type { Options } from './types';export { parse } from './parse';",
    'model/types.ts':
      "throw new Error('type file must not load'); export type Options = string;",
    'model/parse.ts':
      'export function parse(x: string): string; export function parse(x: number): string; export function parse(x: string|number) {return String(x)}',
    'consumer.ts':
      "import { Options, parse } from './model';\nexport const result: Options = parse(1);",
  });
  run('--write');
  expect(read('consumer.ts')).toContain(
    "import type { Options } from './model/types';"
  );
  expect(read('consumer.ts')).toContain(
    "import { parse } from './model/parse';"
  );
  check('consumer.ts');
});
it('allows a retained initializer while guarding dropped dependencies and supports dot specifiers', () => {
  fixture({
    'dir/index.ts': "export * from './service';",
    'dir/service.ts':
      "import { readFile } from 'node:fs'; export const service = create(readFile);",
    'dir/use.ts': "import {service} from '.';",
  });
  run('--write');
  expect(read('dir/use.ts')).toBe("import { service } from './service';");
});
it('retains a private entry referenced by a component or a module augmentation', () => {
  fixture({
    'dir/index.ts': "export * from './service';",
    'dir/service.ts': 'export const service=5;',
    'component.vue': "<script lang='ts'>import {service} from './dir'</script>",
    'augment.d.ts': "declare module './dir' { interface Service {} }",
  });
  const result = run('--write', '--remove', 'dir/index.ts');
  expect(result.blocked.join(' ')).toContain('component.vue');
  expect(result.blocked.join(' ')).toContain('augment.d.ts');
  expect(existsSync(join(root, 'dir/index.ts'))).toBe(true);
});

it('does not treat baseUrl resolution as a public subpath of another project', () => {
  fixture({
    'tsconfig.json':
      '{"compilerOptions":{"baseUrl":"./libs","moduleResolution":"node"}}',
    'libs/shop/project.json': '{}',
    'libs/shop/index.ts': "export { cart } from './cart';",
    'libs/shop/cart.ts': 'export const cart=1;',
    'app/consumer.ts': "import {cart} from 'shop';",
  });
  expect(run('--write').changes).toEqual([]);
  expect(read('app/consumer.ts')).toContain("from 'shop'");
});
it('protects a private barrel referenced by a generated file outside the edit scope', () => {
  fixture({
    'inner/index.ts': "export { x } from './x';",
    'inner/x.ts': 'export const x=1;',
    'tools/build/t.ts': "import {x} from '../../inner';",
  });
  const r = run('--write', '--remove', 'inner/index.ts');
  expect(r.blocked.join(' ')).toContain('tools/build/t.ts');
  expect(existsSync(join(root, 'inner/index.ts'))).toBe(true);
});

it('adds one shared alias for app and library consumers and loads only the defining files', () => {
  const base = [
    '{',
    '  "compilerOptions": {',
    '    "module": "ESNext", "moduleResolution": "bundler",',
    '    "paths": {',
    '      "@org/ui": ["./libs/ui/src/index.ts"], // public API',
    '    }',
    '  }',
    '}',
  ].join('\r\n');
  const app = 'apps/shop/src/main.ts';
  const lib = 'libs/orders/src/list.ts';
  fixture({
    'tsconfig.base.json': base,
    'tsconfig.json': '{"extends":"./tsconfig.base.json"}',
    'apps/shop/tsconfig.json': '{"extends":"../../tsconfig.base.json"}',
    'apps/shop/project.json': '{}',
    'libs/orders/project.json': '{}',
    'libs/ui/project.json': '{}',
    'libs/ui/src/index.ts':
      "export * from './lib/controls'; export * from './unused';",
    'libs/ui/src/lib/controls.ts':
      "export {default as Button} from './button'; export type {Size} from './size';",
    'libs/ui/src/lib/button.ts': 'export default function Button() {return 1}',
    'libs/ui/src/lib/size.ts': 'export type Size = number;',
    'libs/ui/src/unused.ts': 'export const unused=2;',
    [app]:
      "import { Button as Buy, type Size } from '@org/ui';\nexport const n: Size = Buy();",
    [lib]: "import { Button } from '@org/ui';\nexport const buy = Button;",
  });
  const preview = run('--dry-run');
  expect(preview.mappings).toEqual([
    {
      file: 'tsconfig.base.json',
      alias: '@org/ui/*',
      target: './libs/ui/src/*',
    },
  ]);
  expect(preview.summary.imports).toBe(2);
  expect(read('tsconfig.base.json')).toBe(base);
  expect(read(app)).toContain("from '@org/ui'");
  const result = run('--write');
  expect(result.changes).toEqual(preview.changes);
  expect(read(app)).toContain(
    "import Buy from '@org/ui/lib/button';\nimport type { Size } from '@org/ui/lib/size';"
  );
  expect(read(lib)).toContain("import Button from '@org/ui/lib/button';");
  expect(read('tsconfig.base.json')).toBe(
    base.replace(
      '// public API\r\n',
      '// public API\r\n      "@org/ui/*": ["./libs/ui/src/*"],\r\n'
    )
  );
  expect(read('apps/shop/tsconfig.json')).toBe(
    '{"extends":"../../tsconfig.base.json"}'
  );
  const { options } = ts.getParsedCommandLineOfConfigFile(
    join(root, 'tsconfig.json'),
    {},
    ts.sys
  );
  const program = ts.createProgram([join(root, app), join(root, lib)], {
    ...options,
    types: [],
    noEmit: true,
    skipLibCheck: true,
  });
  expect(ts.getPreEmitDiagnostics(program).map((d) => d.messageText)).toEqual(
    []
  );
  expect(
    program
      .getSourceFiles()
      .map((f) => f.fileName)
      .filter((f) => f.startsWith(join(root, 'libs/ui')))
      .sort()
  ).toEqual([
    join(root, 'libs/ui/src/lib/button.ts'),
    join(root, 'libs/ui/src/lib/size.ts'),
  ]);
  expect(run().mappings).toEqual([]);
  expect(run().changes).toEqual([]);
});

it('handles wildcard library aliases in NodeNext and an inherited baseUrl', () => {
  fixture({
    'tsconfig.json': '{"extends":"./config/tsconfig.base.json"}',
    'config/tsconfig.base.json':
      '{"compilerOptions":{"module":"NodeNext","moduleResolution":"NodeNext","baseUrl":"../libs","paths":{"@org/*":["*/src/index.ts"]}}}',
    'package.json': '{"type":"module"}',
    'app/main.ts': "import {f} from '@org/ui';",
    'libs/ui/project.json': '{}',
    'libs/ui/src/index.ts': "export {f} from './f.js';",
    'libs/ui/src/f.ts': 'export const f = 3;',
  });
  const result = run('--write');
  expect(result.mappings).toEqual([
    {
      file: 'config/tsconfig.base.json',
      alias: '@org/ui/*',
      target: './ui/src/*',
    },
  ]);
  expect(read('app/main.ts')).toBe("import { f } from '@org/ui/f.js';");
  expect(
    JSON.parse(read('config/tsconfig.base.json')).compilerOptions.paths[
      '@org/*'
    ]
  ).toEqual(['*/src/index.ts']);
});

it('keeps existing subpath aliases and avoids config edits for failed or blocked rewrites', () => {
  const base =
    '{"compilerOptions":{"paths":{"@org/ui":["./libs/ui/src/index.ts"],"@org/ui/button":["./libs/ui/src/lib/button.ts"]}}}';
  fixture({
    'tsconfig.json': base,
    'libs/ui/project.json': '{}',
    'libs/ui/src/index.ts':
      "export {Button} from './lib/button'; export {Badge} from './lib/badge';",
    'libs/ui/src/lib/button.ts': 'export const Button=1;',
    'libs/ui/src/lib/badge.ts': 'export const Badge=2;',
    'app.ts': "import {Button} from '@org/ui';",
    'other.ts': "import {Badge, missing} from '@org/ui';",
    'valid.ts': "import {Badge} from '@org/ui';",
  });
  expect(run('--write', 'app.ts', 'other.ts').mappings).toEqual([]);
  expect(read('app.ts')).toContain("from '@org/ui/button'");
  expect(read('other.ts')).toContain("from '@org/ui'");
  expect(
    run('--write', '--remove', 'libs/ui/src/index.ts', 'valid.ts').summary.mode
  ).toBe('blocked');
  expect(read('tsconfig.json')).toBe(base);
  expect(read('valid.ts')).toContain("from '@org/ui'");
});

it('never overrides a conflicting workspace alias or drops a side effect', () => {
  const base =
    '{"compilerOptions":{"paths":{"@org/ui":["./libs/ui/src/index.ts"],"@org/ui/*":["./private/*"]}}}';
  fixture({
    'tsconfig.json': base,
    'libs/ui/project.json': '{}',
    'libs/ui/src/index.ts': "export {Button} from './button';",
    'libs/ui/src/button.ts': 'export const Button=1;',
    'private/button.ts': 'export const Button=2;',
    'app.ts': "import {Button} from '@org/ui';",
  });
  expect(run('--write').changes).toEqual([]);
  expect(read('tsconfig.json')).toBe(base);
  const noSubpath = base.replace(',"@org/ui/*":["./private/*"]', '');
  writeFileSync(join(root, 'tsconfig.json'), noSubpath);
  writeFileSync(
    join(root, 'libs/ui/src/index.ts'),
    "export {Button} from './button'; export * from './init';"
  );
  writeFileSync(
    join(root, 'libs/ui/src/init.ts'),
    'export const init=register();'
  );
  const r = run('--write');
  expect(r.skipped[0].reason).toMatch(/initialization/);
  expect(r.mappings).toEqual([]);
  expect(read('tsconfig.json')).toBe(noSubpath);
});

it('bypasses a library forwarding an external dependency while dropping inert siblings', () => {
  fixture({
    'tsconfig.json':
      '{"compilerOptions":{"paths":{"@org/ui":["./libs/ui/src/index.ts"]}}}',
    'libs/ui/project.json': '{}',
    'libs/ui/src/index.ts':
      "export * from './unused'; export {read} from './reader';",
    'libs/ui/src/unused.ts': 'export const other=3;',
    'libs/ui/src/reader.ts':
      "import {readFile} from 'node:fs'; export const read=readFile;",
    'app.ts': "import {read} from '@org/ui';",
  });
  run('--write');
  expect(read('app.ts')).toContain("from '@org/ui/reader'");
});

it('blocks wildcard edits shadowing another project outside the migration scope', () => {
  const base =
    '{"compilerOptions":{"paths":{"@org/*":["./libs/*/src/index.ts"]}}}';
  fixture({
    'tsconfig.json': base,
    'libs/ui/project.json': '{}',
    'libs/ui/src/index.ts': "export {Button} from './button';",
    'libs/ui/src/button.ts': 'export const Button=1;',
    'libs/ui/testing/src/index.ts': 'export const harness=2;',
    'outside.ts': "import {harness} from '@org/ui/testing';",
    'app.ts': "import {Button} from '@org/ui';",
  });
  const result = run('--write', 'app.ts');
  expect(result.blocked.join(' ')).toContain(
    'outside.ts would resolve @org/ui/testing differently'
  );
  expect(read('tsconfig.json')).toBe(base);
  expect(read('app.ts')).toContain("from '@org/ui'");
});

it('uses a verified package export even if its public name differs from its source path', () => {
  const pkg = JSON.stringify({
    name: '@org/ui',
    exports: {
      '.': './src/index.ts',
      './button': { import: './src/lib/button.ts' },
    },
  });
  fixture({
    '.gitignore': 'node_modules/',
    'tsconfig.json':
      '{"compilerOptions":{"module":"esnext","moduleResolution":"bundler"}}',
    'packages/ui/package.json': pkg,
    'packages/ui/src/index.ts':
      "export { Button } from './lib/button'; export { Box } from './lib/box';",
    'packages/ui/src/lib/button.ts': 'export const Button=1;',
    'packages/ui/src/lib/box.ts': 'export const Box=2;',
    'apps/shop/main.ts':
      "import {Button} from '@org/ui';\nimport {Box} from '@org/ui';",
  });
  mkdirSync(join(root, 'node_modules/@org'), { recursive: true });
  symlinkSync(
    join(root, 'packages/ui'),
    join(root, 'node_modules/@org/ui'),
    'junction'
  );
  const result = run('--write');
  expect(result.mappings).toEqual([]);
  expect(read('apps/shop/main.ts')).toBe(
    "import { Button } from '@org/ui/button';\nimport {Box} from '@org/ui';"
  );
  expect(read('packages/ui/package.json')).toBe(pkg);
});

it('skips an incompatible baseUrl without losing valid edits in other projects', () => {
  fixture({
    'tsconfig.json': '{"extends":"./tsconfig.base.json"}',
    'apps/a/tsconfig.json':
      '{"extends":"../../tsconfig.base.json","compilerOptions":{"baseUrl":"."}}',
    'apps/a/main.ts': "import {Tag} from '@org/ui';",
    'apps/b/main.ts': "import {Tag} from '@org/ui';",
    'libs/ui/project.json': '{}',
    'libs/ui/src/index.ts': "export {Tag} from './tag';",
    'libs/ui/src/tag.ts': 'export const Tag=1;',
  });
  writeFileSync(
    join(root, 'tsconfig.base.json'),
    JSON.stringify({
      compilerOptions: {
        baseUrl: '.',
        paths: { '@org/ui': [join(root, 'libs/ui/src/index.ts')] },
      },
    })
  );
  const result = run('--write');
  expect(result.summary.imports).toBe(1);
  expect(result.skipped[0].file).toBe('apps/a/main.ts');
  expect(read('apps/a/main.ts')).toContain("from '@org/ui'");
  expect(read('apps/b/main.ts')).toContain("from '@org/ui/tag'");
});

it('never emits type-only import syntax in JavaScript consumers', () => {
  const input = "import { Button, Size } from './ui';";
  const consumers = ['app.js', 'view.jsx', 'page.mjs', 'legacy.cjs'];
  fixture({
    'ui/index.ts':
      "export { Button } from './button'; export type * from './size';",
    'ui/button.ts': 'export const Button=1;',
    'ui/size.ts': 'export type Size = number;',
    'runtime.js': "import {Button} from './ui';",
    ...Object.fromEntries(consumers.map((name) => [name, input])),
  });
  const result = run('--write');
  expect(result.skipped.map((s) => s.reason)).toEqual(
    consumers.map(() => 'type-only import in JavaScript')
  );
  for (const name of consumers) expect(read(name)).toBe(input);
  expect(read('runtime.js')).toBe("import { Button } from './ui/button';");
});

it('keeps module mocks and explicit unmock calls effective across files', () => {
  const calls = ['mock.module', 'jest.setMock', 'vi.unmock', 'jest.dontMock'];
  const files = { 'lib/client.ts': 'export const load=1;' };
  for (const [i, call] of calls.entries()) {
    files['lib/api' + i + '.ts'] = "export { load } from './client';";
    files['app' + i + '.ts'] = "import {load} from './lib/api" + i + "';";
    files['app' + i + '.spec.ts'] = call + "('./lib/api" + i + "');";
  }
  fixture(files);
  const result = run('--write');
  expect(result.changes).toEqual([]);
  expect(result.skipped.map((s) => s.reason)).toEqual(
    calls.map(() => 'mocked module')
  );
});

it('blocks deletion of paths in build arrays and URL constructors', () => {
  fixture({
    'lib/index.ts': "export { widget } from './widget';",
    'lib/widget.ts': 'export const widget=1;',
    'scripts/build.mjs': "await build({ entryPoints: ['lib/index.ts'] });",
    'loader.ts': "const path = new URL('./lib/index.ts', import.meta.url);",
  });
  const r = run('--write', '--remove', 'lib/index.ts');
  expect(r.blocked).toContain(
    'scripts/build.mjs still references lib/index.ts'
  );
  expect(r.blocked).toContain('loader.ts still references lib/index.ts');
  expect(existsSync(join(root, 'lib/index.ts'))).toBe(true);
});

function buildableFixture(files = {}, paths = {}) {
  const mapping = { '@org/ui': ['./libs/ui/src/index.ts'], ...paths };
  fixture({
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        module: 'esnext',
        moduleResolution: 'bundler',
        paths: mapping,
      },
    }),
    'apps/shop/project.json': '{}',
    'apps/shop/main.mjs':
      "import {button} from '@org/ui'; console.log(String(button()));",
    'libs/cart/project.json': '{}',
    'libs/cart/use.ts': "import {button} from '@org/ui';",
    'libs/ui/project.json': '{"targets":{"build":{"executor":"@nx/js:tsc"}}}',
    'libs/ui/src/index.ts': "export {button} from './button';",
    'libs/ui/src/button.ts': 'export const button = () => 42;',
    'libs/ui/src/inside.ts': "import {button} from './index';",
    ...files,
  });
}

it('keeps buildable aliases intact while rewriting internal imports', () => {
  buildableFixture();
  const config = read('tsconfig.json');
  const r = run('--write', '--assume-side-effect-free');
  expect(r.mappings).toEqual([]);
  expect(r.skipped).toHaveLength(2);
  expect(r.skipped[0].reason).toMatch(/public subpath/);
  expect(read('apps/shop/main.mjs')).toContain("from '@org/ui'");
  expect(read('libs/cart/use.ts')).toContain("from '@org/ui'");
  expect(read('libs/ui/src/inside.ts')).toContain("from './button'");
  expect(read('tsconfig.json')).toBe(config);
  expect(
    run('--remove', 'libs/ui/src/index.ts').blocked.length
  ).toBeGreaterThan(0);
});

it.each([
  [
    'project.json',
    'libs/ui/project.json',
    '{"targets":{"build":{"command":"bundle"}}}',
  ],
  [
    'npm build script',
    'libs/ui/package.json',
    '{"scripts":{"build":"bundle"}}',
  ],
  ['npm main', 'libs/ui/package.json', '{"main":"./dist/index.js"}'],
  [
    'package Nx target',
    'libs/ui/package.json',
    '{"nx":{"targets":{"build":{}}}}',
  ],
  ['ng-packagr', 'libs/ui/ng-package.json', '{}'],
  [
    'legacy Angular target',
    'angular.json',
    '{"projects":{"ui":{"root":"libs/ui","architect":{"build":{}}}}}',
  ],
])(
  'does not trust a source wildcard for a library with %s',
  (_, config, text) => {
    buildableFixture(
      { 'libs/ui/project.json': '{}', [config]: text },
      { '@org/ui/*': ['./libs/ui/src/*'] }
    );
    const result = run('--write', 'apps/shop', 'libs/cart');
    expect(result.changes).toEqual([]);
    expect(result.mappings).toEqual([]);
    expect(result.skipped).toHaveLength(2);
  }
);

it('checks inferred Nx targets and defaults to keeping uncertain library imports', () => {
  const graph = (targets) =>
    JSON.stringify({
      graph: { nodes: { ui: { data: { root: 'libs/ui', targets } } } },
    });
  buildableFixture({
    'libs/ui/project.json': '{}',
    'nx.json': '{"plugins":["@nx/js/typescript"]}',
    'buildable.json': graph({ build: {} }),
    'source.json': graph({ test: {} }),
  });
  expect(run('apps/shop').changes).toEqual([]);
  expect(run('--nx-graph', 'buildable.json', 'apps/shop').changes).toEqual([]);
  const src = run('--nx-graph', 'source.json', 'apps/shop');
  expect(src.changes).toHaveLength(1);
  expect(src.mappings).toHaveLength(1);
});

it('checks a built secondary export with Node independently of TypeScript aliases', () => {
  const pkg = {
    name: '@org/ui',
    type: 'module',
    exports: { '.': './dist/index.mjs', './button': './dist/button.mjs' },
  };
  buildableFixture(
    {
      '.gitignore': 'node_modules/\ndist/\n',
      'libs/ui/package.json': JSON.stringify(pkg),
      'libs/ui/dist/index.mjs': 'export const button=()=>42;',
    },
    { '@org/ui/button': ['./libs/ui/src/button.ts'] }
  );
  mkdirSync(join(root, 'node_modules/@org'), { recursive: true });
  symlinkSync(
    join(root, 'libs/ui'),
    join(root, 'node_modules/@org/ui'),
    'junction'
  );
  const runBuilt = () =>
    execFileSync(process.execPath, ['apps/shop/main.mjs'], {
      cwd: root,
      encoding: 'utf8',
    });
  expect(runBuilt()).toBe('42\n');
  expect(run('--write', 'apps/shop').changes).toEqual([]);
  expect(runBuilt()).toBe('42\n');
  writeFileSync(
    join(root, 'libs/ui/dist/button.mjs'),
    'export const button=()=>42;'
  );
  const result = run('--write', 'apps/shop');
  expect(result.mappings).toEqual([]);
  expect(read('apps/shop/main.mjs')).toContain("from '@org/ui/button'");
  expect(runBuilt()).toBe('42\n');
  expect(read('libs/ui/package.json')).toBe(JSON.stringify(pkg));
});

it('distinguishes explicit source paths from directory imports across a build boundary', () => {
  buildableFixture({
    'libs/cart/use.ts': [
      "import { button as a } from '../ui/src/index';",
      "import { button as b } from '../ui/src/index.js';",
      "import { button as c } from '../ui/src/index.ts';",
      "import { button as d } from '../ui/src';",
    ].join('\n'),
  });
  const result = run('--write', 'libs/cart');
  expect(result.mappings).toEqual([]);
  expect(read('libs/cart/use.ts')).toBe(
    [
      "import { button as a } from '../ui/src/button';",
      "import { button as b } from '../ui/src/button.js';",
      "import { button as c } from '../ui/src/button.ts';",
      "import { button as d } from '../ui/src';",
    ].join('\n')
  );
});

it('does not create a private source path through a local re-export of a built dependency', () => {
  buildableFixture({
    'libs/cart/public.ts': "export {button} from '@org/ui';",
    'libs/cart/use.ts': "import {button} from './public';",
  });
  const r = run('--write', 'libs/cart');
  expect(r.changes).toEqual([]);
  expect(read('libs/cart/use.ts')).toContain("from './public'");
});
