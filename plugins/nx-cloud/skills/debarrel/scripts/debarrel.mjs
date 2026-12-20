import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { checkRemovals, applyChanges } from './changes.mjs';
import { workspace } from './modules.mjs';

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    root: { type: 'string' },
    project: { type: 'string' },
    'nx-graph': { type: 'string' },
    write: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    json: { type: 'boolean' },
    remove: { type: 'string', multiple: true, default: [] },
    'assume-side-effect-free': { type: 'boolean' },
    help: { type: 'boolean' },
  },
});
if (args.help) {
  console.log(
    'node debarrel.mjs [--root dir] [--project tsconfig.json] [--nx-graph graph.json] [--dry-run | --write] [--remove path] [--assume-side-effect-free] [--json] [file-or-dir ...]'
  );
  process.exit(0);
}
function main() {
  if (args.write && args['dry-run'])
    throw new Error('Choose --write or --dry-run.');
  const root = realpathSync(args.root ?? '.');
  const local = createRequire(path.join(root, 'package.json'));
  let ts;
  try {
    ts = local('typescript');
  } catch {
    throw new Error('Install TypeScript in the target workspace first.');
  }
  const paths = positionals.map((p) => path.resolve(root, p));
  const remove = new Set(args.remove.map((p) => path.resolve(root, p)));
  const source = /\.[cm]?[jt]sx?$/i;
  const declaration = /\.d\.[cm]?ts$/i;
  const files = new Set(),
    readers = new Set(),
    configs = new Set();
  const prefix = execFileSync('git', ['rev-parse', '--show-prefix'], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
  if (prefix)
    throw new Error(
      'Use --root for the Git root and pass subdirectories as positional arguments.'
    );
  const listed = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '.'],
    { cwd: root, encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 }
  );
  for (const name of listed.split('\0')) {
    if (!name) continue;
    const config =
      /(^|\/)(angular|ng-package|nx|package|project|workspace|(?:js|ts)config[^/]*)\.json$/.test(
        name
      );
    if (
      !config &&
      !source.test(name) &&
      !/\.(vue|svelte|astro|mdx)$/.test(name)
    )
      continue;
    const file = path.join(root, name);
    if (
      !existsSync(file) ||
      realpathSync(file) !== file ||
      !statSync(file).isFile()
    )
      continue;
    if (config) {
      configs.add(file);
      continue;
    }
    readers.add(file);
    if (
      source.test(name) &&
      !declaration.test(name) &&
      !/(^|\/)(node_modules|dist|coverage|\.nx|build|out|generated|vendor)\//.test(
        name
      )
    )
      files.add(file);
  }
  const ws = workspace(
    ts,
    root,
    files,
    args.project && path.resolve(root, args.project),
    configs,
    args['nx-graph'] && path.resolve(root, args['nx-graph'])
  );
  // A mock in a test can intercept an import in a completely different file.
  // Check both the receiver (mock.module) and the method (jest.setMock).
  const mockApi = /mock|requireActual|importActual/i;
  for (const file of readers) {
    const text = readFileSync(file, 'utf8');
    if (!mockApi.test(text)) continue;
    function scan(node) {
      if (
        ts.isCallExpression(node) &&
        mockApi.test(node.expression.getText())
      ) {
        let arg = node.arguments[0];
        if (
          arg &&
          ts.isCallExpression(arg) &&
          arg.expression.kind === ts.SyntaxKind.ImportKeyword
        )
          arg = arg.arguments[0];
        if (arg && ts.isStringLiteralLike(arg)) {
          const target =
            ws.resolve(file, arg.text) ??
            ws.resolve(file, arg.text, ts.ModuleKind.CommonJS);
          if (target) ws.mocked.add(target);
        }
      }
      ts.forEachChild(node, scan);
    }
    scan(ws.parse(file, text));
  }
  const scoped = (f) =>
    !paths.length || paths.some((p) => p === f || f.startsWith(p + path.sep));
  for (const p of paths)
    if (![...files].some((f) => f === p || f.startsWith(p + path.sep)))
      throw new Error('No source files in ' + p);
  const changes = [],
    skipped = [],
    edits = new Map(),
    barrels = new Set(),
    originals = new Map();
  for (const file of remove)
    if (files.has(file)) originals.set(file, readFileSync(file, 'utf8'));
  for (const file of files) {
    if (!scoped(file)) continue;
    const ast = ws.parse(file);
    if (ast.parseDiagnostics.length) {
      skipped.push({ file: ws.display(file), reason: 'syntax error' });
      continue;
    }
    const newline = ast.text.includes('\r\n') ? '\r\n' : '\n';
    const patches = [];
    for (const node of ast.statements) {
      if (
        !ts.isImportDeclaration(node) ||
        !ts.isStringLiteral(node.moduleSpecifier)
      )
        continue;
      const name = node.moduleSpecifier.text;
      const barrel = ws.resolve(file, name);
      if (!barrel || !ws.inspect(barrel).pure) continue;
      barrels.add(barrel);
      const start = node.getStart(ast),
        before = ast.text.slice(start, node.end);
      const location = {
        file: ws.display(file),
        line: ast.getLineAndCharacterOfPosition(start).line + 1,
        from: name,
      };
      const skip = (reason) => skipped.push({ ...location, reason });
      if (ws.mocked.has(barrel)) {
        skip('mocked module');
        continue;
      }
      const clause = node.importClause,
        bindings = clause?.namedBindings;
      if (
        !clause ||
        (bindings && ts.isNamespaceImport(bindings)) ||
        node.attributes ||
        node.assertClause ||
        /\/[*/]/.test(before)
      ) {
        skip('side-effect, namespace, attributed or commented import');
        continue;
      }
      const entries = [];
      if (clause.name)
        entries.push({ name: 'default', local: clause.name.text });
      for (const e of bindings?.elements ?? [])
        entries.push({
          name: (e.propertyName ?? e.name).text,
          local: e.name.text,
          type: e.isTypeOnly,
        });
      if (!entries.length) {
        skip('empty import');
        continue;
      }
      const groups = new Map();
      const pending = [];
      let reason;
      for (const e of entries) {
        const leaf = ws.origin(barrel, e.name);
        if (!leaf) {
          reason = 'ambiguous, cyclic, mocked or unresolved export ' + e.name;
          break;
        }
        if (
          /\.[cm]?jsx?$/i.test(file) &&
          (clause.isTypeOnly || e.type || leaf.type)
        ) {
          reason = 'type-only import in JavaScript';
          break;
        }
        const spec = ws.direct(file, name, barrel, leaf.file, pending);
        if (
          !spec ||
          !ts.isIdentifierText(leaf.name, ts.ScriptTarget.Latest) ||
          /['"\\\r\n]/.test(spec)
        ) {
          reason = ws.needsPublicEntry(file, barrel, leaf.file, name)
            ? 'no verified public subpath for buildable or packaged library ' +
              name
            : 'no verified direct path to ' + ws.display(leaf.file);
          break;
        }
        if (!groups.has(spec)) groups.set(spec, []);
        groups.get(spec).push({
          local: e.local,
          name: leaf.name,
          type: clause.isTypeOnly || e.type || leaf.type,
          file: leaf.file,
        });
      }
      if (reason) {
        skip(reason);
        continue;
      }
      const runtime = [...groups.values()]
        .filter((group) => group.some((e) => !e.type))
        .map((group) => group[0].file);
      if (
        !clause.isTypeOnly &&
        !args['assume-side-effect-free'] &&
        !ws.preservesEvaluation(barrel, runtime)
      ) {
        skip('possible module initialization effects');
        continue;
      }
      const quote = node.moduleSpecifier.getText(ast)[0],
        end = before.endsWith(';') ? ';' : '';
      const indent = ast.text
        .slice(ast.text.lastIndexOf('\n', start - 1) + 1, start)
        .match(/^\s*/)[0];
      const lines = [];
      for (const [spec, group] of groups) {
        const allTypes = group.every((e) => e.type);
        const def = group.find((e) => e.name === 'default' && !e.type);
        const named = group
          .filter((e) => e !== def)
          .map(
            (e) =>
              (e.type && !allTypes ? 'type ' : '') +
              e.name +
              (e.local === e.name ? '' : ' as ' + e.local)
          );
        const items = [
          def?.local,
          named.length ? '{ ' + named.join(', ') + ' }' : null,
        ].filter(Boolean);
        lines.push(
          'import ' +
            (allTypes ? 'type ' : '') +
            items.join(', ') +
            ' from ' +
            quote +
            spec +
            quote +
            end
        );
      }
      const after = lines.join(newline + indent);
      ws.paths.accept(pending);
      patches.push({ start, end: node.end, after });
      changes.push({ ...location, before, after });
    }
    if (patches.length) {
      let text = ast.text;
      for (const p of patches.reverse())
        text = text.slice(0, p.start) + p.after + text.slice(p.end);
      if (ws.parse(file, text).parseDiagnostics.length)
        throw new Error('Invalid output for ' + file);
      edits.set(file, { before: ast.text, after: text });
    }
  }
  const sourceFiles = edits.size;
  const blocked = remove.size
    ? checkRemovals({ ts, ws, root, readers, configs, files, remove, edits })
    : [];
  const mappings = ws.paths.plan(edits, readers, blocked);
  if (args.write && !blocked.length) applyChanges(edits, originals);
  const summary = {
    mode: blocked.length ? 'blocked' : args.write ? 'write' : 'preview',
    files: sourceFiles,
    mappings: mappings.length,
    imports: changes.length,
    skipped: skipped.length,
    removed: args.write && !blocked.length ? remove.size : 0,
  };
  const result = {
    summary,
    mappings,
    changes,
    skipped,
    barrels: [...barrels].map(ws.display),
    remove: [...remove].map(ws.display),
    blocked,
  };
  if (args.json) console.log(JSON.stringify(result, null, 2));
  else {
    for (const { file, alias, target } of mappings)
      console.log(file + ' + ' + alias + ' → ' + target);
    for (const c of changes)
      console.log(
        c.file +
          '#' +
          c.line +
          '\n- ' +
          c.before +
          '\n+ ' +
          c.after.split('\n').join('\n+ ')
      );
    for (const s of skipped)
      console.log(
        'Skip ' + s.file + (s.line ? '#' + s.line : '') + ' — ' + s.reason
      );
    for (const f of result.remove) console.log('Remove ' + f);
    for (const b of blocked) console.error('Blocked — ' + b);
    console.log(
      summary.mode +
        ' — ' +
        changes.length +
        ' imports in ' +
        sourceFiles +
        ' source files, ' +
        mappings.length +
        ' path mappings, ' +
        skipped.length +
        ' skipped, ' +
        remove.size +
        ' removals requested'
    );
  }
  if (blocked.length) process.exitCode = 1;
}
try {
  main();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
