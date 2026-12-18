import path from 'node:path/posix';
import { ts } from './workspace.mjs';

export const source = /\.[cm]?[jt]sx?$/;

// Keep only the facts needed for replay, not a compiler AST per Git blob.
// An empty name list means a namespace, side-effect or dynamic import.
export function parseModule(file, text) {
  const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  const requests = [];
  const locals = new Set();
  const bindings = new Map();
  for (const s of ast.statements) {
    if (!ts.isImportDeclaration(s) || !s.importClause) continue;
    const { name, namedBindings } = s.importClause;
    const spec = s.moduleSpecifier.text;
    if (name) bindings.set(name.text, { spec, name: 'default' });
    if (namedBindings && ts.isNamedImports(namedBindings)) {
      for (const e of namedBindings.elements)
        bindings.set(e.name.text, {
          spec,
          name: (e.propertyName ?? e.name).text,
        });
    }
  }
  const forwards = new Map();
  const stars = [];
  const add = (spec, names = []) => requests.push({ spec, names });
  for (const s of ast.statements) {
    if (ts.isImportDeclaration(s)) {
      const c = s.importClause;
      const b = c?.namedBindings;
      const names = c?.name ? ['default'] : [];
      if (b && ts.isNamedImports(b)) {
        for (const e of b.elements) names.push((e.propertyName ?? e.name).text);
      }
      add(s.moduleSpecifier.text, b && ts.isNamespaceImport(b) ? [] : names);
    } else if (ts.isExportDeclaration(s)) {
      const spec = s.moduleSpecifier?.text;
      const clause = s.exportClause;
      if (!clause) {
        stars.push(spec);
        add(spec);
      } else if (ts.isNamespaceExport(clause)) {
        locals.add(clause.name.text);
        if (spec) add(spec);
      } else {
        const names = [];
        for (const e of clause.elements) {
          const name = (e.propertyName ?? e.name).text;
          if (spec) {
            forwards.set(e.name.text, { spec, name });
            names.push(name);
          } else if (bindings.has(name))
            forwards.set(e.name.text, bindings.get(name));
          else locals.add(e.name.text);
        }
        if (spec) add(spec, names);
      }
    } else if (ts.isExportAssignment(s)) {
      if (ts.isIdentifier(s.expression) && bindings.has(s.expression.text))
        forwards.set('default', bindings.get(s.expression.text));
      else locals.add('default');
    } else if (
      s.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      if (s.modifiers.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword))
        locals.add('default');
      else if (ts.isVariableStatement(s)) {
        for (const d of s.declarationList.declarations)
          locals.add(d.name.getText(ast));
      } else if (s.name) locals.add(s.name.text);
    }
  }
  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) &&
          node.expression.text === 'require') ||
        (ts.isPropertyAccessExpression(node.expression) &&
          ts.isIdentifier(node.expression.expression) &&
          node.expression.expression.text === 'require' &&
          node.expression.name.text === 'resolve'))
    ) {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteralLike(arg)) add(arg.text);
    }
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(
        node.argument.literal.text,
        node.qualifier && ts.isIdentifier(node.qualifier)
          ? [node.qualifier.text]
          : []
      );
    }
    ts.forEachChild(node, visit);
  }
  ts.forEachChild(ast, visit);
  // Only pure forwarding modules disappear. An index with its own code
  // or a side-effect import is an implementation file too.
  const barrel =
    !locals.size &&
    (forwards.size > 0 || stars.length > 0) &&
    ast.statements.every(
      (s) =>
        ts.isExportDeclaration(s) ||
        ts.isExportAssignment(s) ||
        (ts.isImportDeclaration(s) && s.importClause) ||
        ts.isEmptyStatement(s)
    );
  return { requests, locals, forwards, stars, barrel };
}

const extensions = [
  '',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mts',
  '.mjs',
  '.cts',
  '.cjs',
  '.d.ts',
  '.json',
];
function resolvePath(files, base) {
  if (files.has(base)) return base;
  const stem = base.replace(/\.(?:mjs|cjs|jsx?)$/, '');
  for (const prefix of [stem, stem + '/index']) {
    for (const ext of extensions)
      if (files.has(prefix + ext)) return prefix + ext;
  }
}

// Resolve the package exports from this revision, including packages that
// have since moved or changed their names. No checkout or install per SHA.
function resolver(files, packages, warnings, compilerOptions = {}) {
  const { paths = {}, baseUrl } = compilerOptions;
  const aliases = Object.keys(paths).sort(
    (a, b) => b.split('*')[0].length - a.split('*')[0].length
  );
  function fromAlias(spec) {
    for (const key of aliases) {
      const [prefix, suffix] = key.split('*');
      if (
        suffix === undefined
          ? key !== spec
          : !spec.startsWith(prefix) || !spec.endsWith(suffix)
      )
        continue;
      const wildcard = spec.slice(
        prefix.length,
        spec.length - (suffix?.length ?? 0)
      );
      for (const target of paths[key]) {
        const file = resolvePath(
          files,
          path.join(baseUrl ?? '.', target.replace('*', wildcard))
        );
        if (file) return file;
      }
      if (key !== '*') warnings.add('tsconfig paths → ' + spec);
      break;
    }
    if (baseUrl) return resolvePath(files, path.join(baseUrl, spec));
  }
  const byName = new Map();
  for (const [file, pkg] of packages) {
    if (pkg.name) byName.set(pkg.name, { dir: path.dirname(file), pkg });
  }
  const cache = new Map();
  return (file, spec) => {
    const relative = spec.startsWith('.');
    const base = relative ? path.join(path.dirname(file), spec) : spec;
    const key = relative ? './' + base : spec;
    if (cache.has(key)) return cache.get(key);
    let result;
    if (relative) result = resolvePath(files, base.split('?')[0]);
    else if (!(result = fromAlias(spec))) {
      const name = spec
        .split('/')
        .slice(0, spec.startsWith('@') ? 2 : 1)
        .join('/');
      const entry = byName.get(name);
      if (!entry) return;
      const { pkg, dir } = entry;
      const subpath = '.' + spec.slice(name.length);
      const exp = pkg.exports;
      let value =
        exp?.[subpath] ?? (subpath !== '.' ? exp?.['./*'] : undefined);
      if (subpath === '.' && !value) {
        value =
          (typeof exp === 'string' ? exp : exp?.types ?? exp?.default) ??
          pkg.main ??
          pkg.types ??
          'src/index';
      }
      const target =
        typeof value === 'string'
          ? value
          : value?.types ?? value?.import ?? value?.default;
      const entryPoint = path.join(
        dir,
        typeof target === 'string'
          ? target.replace('*', subpath.slice(2))
          : subpath
      );
      result = resolvePath(files, entryPoint.split('?')[0]);
      if (!result && subpath === '.')
        result =
          resolvePath(files, path.join(dir, 'src/index')) ??
          resolvePath(files, path.join(dir, 'index'));
    }
    if (!result) warnings.add(file + ' → ' + spec);
    cache.set(key, result);
    return result;
  };
}

export function link(map, key, value) {
  if (!map.has(key)) map.set(key, new Set());
  map.get(key).add(value);
}

export function importGraphs(
  { files, packages, modules, compilerOptions },
  ws,
  warnings
) {
  const resolve = resolver(files, packages, warnings, compilerOptions);
  const symbols = new Map();
  const active = new Set();
  // Follow named aliases and nested export-stars. A failed star search is
  // not cached because it can be a cycle. Unknown symbols keep the full entry.
  function origin(file, name) {
    const mod = modules.get(file);
    if (!mod || mod.locals.has(name)) return file;
    const key = file + '#' + name;
    if (symbols.has(key)) return symbols.get(key);
    if (active.has(key)) return;
    active.add(key);
    const forward = mod.forwards.get(name);
    let result;
    if (forward) {
      const next = resolve(file, forward.spec);
      result = next ? origin(next, forward.name) ?? next : file;
    } else if (name !== 'default') {
      for (const star of mod.stars) {
        const next = resolve(file, star);
        if (next) result = origin(next, name);
        if (result) break;
      }
    }
    active.delete(key);
    if (result) symbols.set(key, result);
    return result;
  }

  const direct = new Map();
  const barrels = new Set();
  const resolved = new Map();
  const outsideGraph = new Set();
  for (const [file, mod] of modules) {
    if (mod.barrel) barrels.add(file);
    for (const { spec, names } of mod.requests) {
      const target = resolve(file, spec);
      if (!target) continue;
      const dependency = ws.owner(target);
      if (dependency) {
        link(resolved, file, dependency);
        const project = ws.owner(file);
        if (
          project &&
          project !== dependency &&
          ws.projects.get(dependency).root !== '.' &&
          !ws.ignoredProjects.has(project) &&
          !ws.ignoredProjects.has(dependency) &&
          !ws.consumers(dependency).has(project)
        )
          outsideGraph.add(project + ' → ' + dependency);
      }
      if (!names.length) link(direct, target, file);
      for (const name of names)
        link(direct, origin(target, name) ?? target, file);
    }
  }
  // Nx stores the importing file and the target project. If we cannot
  // refine such an edge to a file, keep that project dependency intact.
  const fallback = new Map();
  for (const [file, dependencies] of ws.fileDependencies) {
    // A manifest dependency establishes a project edge, not a source import.
    if (!files.has(file) || !source.test(file)) continue;
    for (const dep of dependencies) {
      if (!resolved.get(file)?.has(dep)) link(fallback, dep, file);
    }
  }
  return {
    direct,
    barrels,
    fallback,
    outsideGraph,
    isSource: (file) => modules.has(file),
  };
}
