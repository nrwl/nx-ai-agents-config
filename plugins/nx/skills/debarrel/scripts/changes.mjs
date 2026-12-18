import {
  existsSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
  renameSync,
  statSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

// Check references against the *planned* sources even outside the edit scope.
// Keep lexical paths as a fallback for project-specific resolvers.
export function checkRemovals({
  ts,
  ws,
  root,
  readers,
  configs,
  files,
  remove,
  edits,
}) {
  const blocked = new Set(),
    aliases = new Map();
  for (const file of remove) {
    const name = ws.display(file);
    if (
      !files.has(file) ||
      !ws.inspect(file).pure ||
      !ws.safe(file) ||
      ws.mocked.has(file)
    ) {
      blocked.add(name + ' is not a safe forwarding module');
      continue;
    }
    const dir = path.dirname(file);
    const stem = file.slice(0, -path.extname(file).length);
    for (const alias of [
      file,
      stem,
      stem + path.extname(file).replace('ts', 'js'),
    ])
      aliases.set(alias, file);
    if (path.basename(stem) === 'index') aliases.set(dir, file);
    if (['index', 'public-api'].includes(path.basename(stem))) {
      const base = path.basename(dir) === 'src' ? path.dirname(dir) : dir;
      if (
        base === root ||
        [base, dir].some((d) =>
          ['package.json', 'project.json', 'ng-package.json'].some((f) =>
            existsSync(path.join(d, f))
          )
        )
      )
        blocked.add(name + ' may be a public entry point');
    }
  }
  function reference(file, spec, resolve = true) {
    const rel = path.resolve(path.dirname(file), spec);
    const target =
      (resolve &&
        (ws.resolve(file, spec) ??
          ws.resolve(file, spec, ts.ModuleKind.CommonJS))) ||
      aliases.get(rel) ||
      aliases.get(path.resolve(root, spec));
    if (remove.has(target))
      blocked.add(ws.display(file) + ' still references ' + ws.display(target));
  }
  for (const file of configs) {
    const parsed = ts.parseConfigFileTextToJson(
      file,
      readFileSync(file, 'utf8')
    );
    if (parsed.error) {
      blocked.add('Cannot verify ' + ws.display(file));
      continue;
    }
    const base = parsed.config?.compilerOptions?.baseUrl;
    function visit(v) {
      if (typeof v === 'string') {
        const spec = v.replace(/^\{(?:workspaceRoot|projectRoot)\}\//, '');
        reference(file, spec, false);
        if (typeof base === 'string')
          reference(file, path.join(base, spec), false);
      } else if (v && typeof v === 'object') Object.values(v).forEach(visit);
    }
    visit(parsed.config);
  }
  for (const file of readers) {
    if (remove.has(file)) continue;
    const text = edits.get(file)?.after ?? readFileSync(file, 'utf8');
    if (!/\.[cm]?[jt]sx?$/.test(file) || /config\.[cm]?[jt]s$/.test(file)) {
      for (const [, spec] of text.matchAll(/['"]([^'"\r\n]+)['"]/g))
        reference(file, spec);
      continue;
    }
    const ast = ws.parse(file, text);
    for (const ref of ast.referencedFiles) reference(file, ref.fileName);
    function check(node) {
      if (ts.isStringLiteralLike(node)) {
        const p = node.parent;
        if (
          ts.isImportDeclaration(p) ||
          ts.isExportDeclaration(p) ||
          ts.isModuleDeclaration(p) ||
          ts.isExternalModuleReference(p) ||
          ts.isLiteralTypeNode(p) ||
          ts.isCallExpression(p)
        )
          reference(file, node.text);
      }
      ts.forEachChild(node, check);
    }
    check(ast);
  }
  return [...blocked];
}

// Stage new contents next to the originals, then replace each file atomically.
// Keep the old bytes until every write and deletion has succeeded.
export function applyChanges(edits, originals) {
  const pending = new Map();
  for (const [file, edit] of edits) pending.set(file, edit);
  for (const [file, before] of originals) pending.set(file, { before });
  const staged = new Map(),
    applied = [];
  try {
    for (const [file, edit] of pending) {
      if (
        realpathSync(file) !== file ||
        readFileSync(file, 'utf8') !== edit.before
      )
        throw new Error('File changed during planning: ' + file);
      edit.mode = statSync(file).mode;
      if (edit.after !== undefined) {
        const tmp = path.join(path.dirname(file), '.debarrel-' + randomUUID());
        staged.set(file, tmp);
        writeFileSync(tmp, edit.after, { flag: 'wx', mode: edit.mode });
      }
    }
    for (const [file, edit] of pending) {
      if (
        realpathSync(file) !== file ||
        readFileSync(file, 'utf8') !== edit.before
      )
        throw new Error('File changed during staging: ' + file);
      if (staged.has(file)) {
        renameSync(staged.get(file), file);
        staged.delete(file);
      } else unlinkSync(file);
      applied.push(file);
    }
  } catch (error) {
    for (const file of applied.reverse()) {
      const { before, after, mode } = pending.get(file);
      try {
        if (after === undefined)
          writeFileSync(file, before, { flag: 'wx', mode });
        else if (readFileSync(file, 'utf8') === after)
          writeFileSync(file, before);
        else console.error('Concurrent edit, review ' + file);
      } catch (e) {
        console.error('Could not restore ' + file + ' — ' + e.message);
      }
    }
    throw error;
  } finally {
    for (const tmp of staged.values()) if (existsSync(tmp)) unlinkSync(tmp);
  }
}
