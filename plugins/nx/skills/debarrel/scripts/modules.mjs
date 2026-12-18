import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { libraryPaths, readOptions } from './paths.mjs';
import { projects } from './projects.mjs';

const slash = (value) => value.split(path.sep).join('/');
const sourceStem = (file) => file.replace(/\.[cm]?[jt]sx?$/i, '');
const relative = (name) =>
  name === '.' ||
  name === '..' ||
  name.startsWith('./') ||
  name.startsWith('../');

// Keep the module graph in the target repository. A plugin installation can
// live far outside the workspace and have a different TypeScript version.
export function workspace(ts, root, files, project, configsInRepo, graphFile) {
  const configs = new Map(),
    modules = new Map(),
    resolutions = new Map(),
    modes = new Map();
  const mocked = new Set();
  const display = (file) => slash(path.relative(root, file));
  const dirs = new Map();
  function nearest(dir, names) {
    const key = dir + '\0' + names.join();
    if (!dirs.has(key)) {
      const found = names.map((name) => path.join(dir, name)).find(existsSync);
      dirs.set(
        key,
        found ?? (dir === root ? undefined : nearest(path.dirname(dir), names))
      );
    }
    return dirs.get(key);
  }
  function options(file) {
    const config =
      project ??
      nearest(path.dirname(file), [
        'tsconfig.json',
        'jsconfig.json',
        'tsconfig.base.json',
      ]);
    if (!configs.has(config)) {
      const opts = config
        ? readOptions(ts, config)
        : { moduleResolution: ts.ModuleResolutionKind.Node10, allowJs: true };
      configs.set(config, {
        opts,
        cache: ts.createModuleResolutionCache(
          root,
          ts.sys.useCaseSensitiveFileNames ? (s) => s : (s) => s.toLowerCase(),
          opts
        ),
      });
    }
    return configs.get(config);
  }
  function mode(file) {
    if (!modes.has(file)) {
      const { opts } = options(file);
      const node = [
        ts.ModuleResolutionKind.Node16,
        ts.ModuleResolutionKind.NodeNext,
      ].includes(ts.getEmitModuleResolutionKind(opts));
      modes.set(
        file,
        node
          ? ts.getImpliedNodeFormatForFile(file, undefined, ts.sys, opts)
          : undefined
      );
    }
    return modes.get(file);
  }
  function resolve(file, name, kind = mode(file)) {
    const key = file + '\0' + kind + '\0' + name;
    if (!resolutions.has(key)) {
      const { opts, cache } = options(file);
      const result = ts.resolveModuleName(
        name,
        file,
        opts,
        ts.sys,
        cache,
        undefined,
        kind
      ).resolvedModule;
      const target = result && path.resolve(result.resolvedFileName);
      resolutions.set(key, files.has(target) ? target : undefined);
    }
    return resolutions.get(key);
  }
  const paths = libraryPaths(ts, root, configsInRepo, display, options, mode);
  const {
    owner: boundary,
    protectedProject,
    isProjectRoot,
  } = projects(ts, root, configsInRepo, graphFile);
  function needsPublicEntry(file, barrel, target, old) {
    const consumer = boundary(file);
    return [barrel, target].some((f) => {
      const dir = boundary(f);
      return (
        (dir !== consumer ||
          (dir === root &&
            !relative(old) &&
            !file.startsWith(path.dirname(barrel) + path.sep))) &&
        protectedProject(dir)
      );
    });
  }
  function direct(file, old, barrel, target, pending) {
    if (file === target) return;
    const ext = path.extname(target);
    let suffix = '';
    if (/\.[cm]?tsx?$/i.test(old)) suffix = ext;
    else if (/\.[cm]?jsx?$/i.test(old) || mode(file) === ts.ModuleKind.ESNext) {
      suffix = ext.replace('ts', 'js');
      if (ext === '.tsx' && options(file).opts.jsx !== ts.JsxEmit.Preserve)
        suffix = '.js';
    }
    const stem = target.slice(0, -ext.length) + suffix;
    const rel = slash(path.relative(path.dirname(file), stem));
    const spec = relative(rel) ? rel : './' + rel;
    const targetProject = boundary(target);
    const guarded = needsPublicEntry(file, barrel, target, old);
    if (guarded && boundary(barrel) !== targetProject) return;
    if (relative(old)) {
      // A fully specified relative source import already consumes source.
      // Directory imports can instead select a package's compiled entry.
      if (
        guarded &&
        sourceStem(path.resolve(path.dirname(file), old)) !== sourceStem(barrel)
      )
        return;
    } else {
      const crossProject = boundary(file) !== targetProject;
      if (!crossProject && !guarded && protectedProject(targetProject))
        return resolve(file, spec) === target ? spec : undefined;
      const { opts } = options(file);
      // Prefer existing subpaths. A baseUrl alone doesn't expose a library.
      const dir = path.dirname(barrel);
      const sub = slash(path.relative(dir, stem));
      const candidates = [
        path.posix.join(old.replace(/\/index(?:\.\w+)?$/, ''), sub),
        path.posix.join(path.posix.dirname(old), sub),
        ...paths.existing(opts, old, target),
      ];
      for (const candidate of candidates)
        if (
          candidate !== old &&
          ((!crossProject && !guarded) ||
            paths.exposed(
              opts,
              candidate,
              target,
              guarded ? file : undefined
            )) &&
          resolve(file, candidate) === target
        )
          return candidate;
      if (guarded) return;
      // Some workspaces infer projects without per-library manifests.
      const inferredLibrary =
        targetProject === root &&
        path.basename(dir) === 'src' &&
        !file.startsWith(dir + path.sep);
      if (
        boundary(barrel) === targetProject &&
        (crossProject || inferredLibrary)
      )
        return paths.propose(
          { file, old, barrel, target, sub, opts, mode: mode(file) },
          pending
        );
      if (!opts.paths && !opts.baseUrl) return;
      if (crossProject) return;
    }
    if (resolve(file, spec) === target) return spec;
  }
  function parse(file, source = readFileSync(file, 'utf8')) {
    return ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  }
  // Only simple declarations and imports are automatically considered inert.
  // Unknown initializers, decorators and side-effect imports require review.
  function inert(expr) {
    return (
      !expr ||
      ts.isLiteralExpression(expr) ||
      ts.isArrowFunction(expr) ||
      ts.isFunctionExpression(expr) ||
      [
        ts.SyntaxKind.TrueKeyword,
        ts.SyntaxKind.FalseKeyword,
        ts.SyntaxKind.NullKeyword,
      ].includes(expr.kind)
    );
  }
  function inspect(file, ast) {
    if (modules.has(file)) return modules.get(file);
    ast ??= parse(file);
    const exports = new Map(),
      imports = new Map(),
      stars = [],
      deps = [];
    let pure = ast.statements.length > 0,
      safe = true;
    const flag = (s, k) => s.modifiers?.some((m) => m.kind === k);
    function add(name, edge) {
      if (edge.local && exports.get(name)?.local) return; // Overload or declaration merge.
      exports.set(name, exports.has(name) ? null : edge);
    }
    for (const s of ast.statements) {
      if (!ts.isImportDeclaration(s)) continue;
      const clause = s.importClause;
      if (!clause) continue;
      const from = s.moduleSpecifier.text;
      if (clause.name)
        imports.set(clause.name.text, {
          from,
          name: 'default',
          type: clause.isTypeOnly,
        });
      const bindings = clause.namedBindings;
      if (bindings && ts.isNamedImports(bindings))
        for (const e of bindings.elements)
          imports.set(e.name.text, {
            from,
            name: (e.propertyName ?? e.name).text,
            type: clause.isTypeOnly || e.isTypeOnly,
          });
    }
    for (const s of ast.statements) {
      if (ts.isEmptyStatement(s)) continue;
      if (ts.isImportDeclaration(s)) {
        if (
          !s.importClause ||
          s.attributes ||
          s.assertClause ||
          (s.importClause.namedBindings &&
            ts.isNamespaceImport(s.importClause.namedBindings))
        )
          pure = safe = false;
        if (!s.importClause?.isTypeOnly) deps.push(s.moduleSpecifier.text);
        continue;
      }
      if (ts.isExportDeclaration(s)) {
        const from = s.moduleSpecifier?.text;
        if (s.attributes || s.assertClause) pure = safe = false;
        if (from && !s.isTypeOnly) deps.push(from);
        if (!s.exportClause) stars.push({ from, type: s.isTypeOnly });
        else if (ts.isNamedExports(s.exportClause)) {
          for (const e of s.exportClause.elements) {
            const name = (e.propertyName ?? e.name).text;
            const edge = from ? { from, name } : imports.get(name);
            if (!edge) pure = false;
            add(
              e.name.text,
              edge
                ? { ...edge, type: edge.type || s.isTypeOnly || e.isTypeOnly }
                : { local: true }
            );
          }
        } else pure = false;
        continue;
      }
      pure = false;
      if (ts.isExportAssignment(s) && !s.isExportEquals)
        add('default', { local: true });
      if (flag(s, ts.SyntaxKind.ExportKeyword)) {
        if (flag(s, ts.SyntaxKind.DefaultKeyword))
          add('default', { local: true });
        else if (s.name && ts.isIdentifier(s.name))
          add(s.name.text, { local: true });
        else if (ts.isVariableStatement(s))
          for (const d of s.declarationList.declarations)
            if (ts.isIdentifier(d.name)) add(d.name.text, { local: true });
      }
      if (
        ts.isInterfaceDeclaration(s) ||
        ts.isTypeAliasDeclaration(s) ||
        ts.isFunctionDeclaration(s)
      )
        continue;
      if (
        ts.isVariableStatement(s) &&
        s.declarationList.declarations.every(
          (d) => ts.isIdentifier(d.name) && inert(d.initializer)
        )
      )
        continue;
      if (ts.isExportAssignment(s) && inert(s.expression)) continue;
      if (
        ts.isClassDeclaration(s) &&
        !s.heritageClauses &&
        !flag(s, ts.SyntaxKind.Decorator) &&
        s.members.every(
          (m) =>
            !ts.isClassStaticBlockDeclaration(m) &&
            !flag(m, ts.SyntaxKind.Decorator) &&
            !m.parameters?.some((p) => flag(p, ts.SyntaxKind.Decorator)) &&
            !(m.name && ts.isComputedPropertyName(m.name)) &&
            (!flag(m, ts.SyntaxKind.StaticKeyword) || inert(m.initializer))
        )
      )
        continue;
      safe = false;
    }
    const broken = ast.parseDiagnostics.length > 0;
    const info = {
      exports,
      stars,
      deps,
      pure: !broken && pure && !!(exports.size || stars.length),
      safe: !broken && safe,
      broken,
    };
    modules.set(file, info);
    return info;
  }
  const safety = new Map();
  function safe(file) {
    if (safety.has(file)) return safety.get(file);
    // A back edge makes module evaluation order significant.
    safety.set(file, false);
    const mod = inspect(file);
    const ok =
      mod.safe &&
      mod.deps.every((spec) => {
        const dep = resolve(file, spec);
        return dep && safe(dep);
      });
    safety.set(file, !!ok);
    return !!ok;
  }
  // Drop inert siblings but evaluate all potentially effectful leaves in order.
  function preservesEvaluation(file, targets) {
    if (safe(file)) return true;
    const seen = new Set(),
      order = [];
    function visit(f) {
      if (!f || mocked.has(f)) return false;
      if (seen.has(f)) return true;
      seen.add(f);
      const mod = inspect(f);
      if (mod.pure) return mod.deps.every((spec) => visit(resolve(f, spec)));
      if (!safe(f)) order.push(f);
      return !mod.broken;
    }
    const retained = targets.filter((f) => !safe(f));
    return (
      visit(file) &&
      order.length === retained.length &&
      order.every((f, i) => retained[i] === f)
    );
  }
  // undefined means absent. null means ambiguous or unsafe to resolve.
  const origins = new Map();
  function origin(file, name) {
    if (mocked.has(file)) return null;
    const key = file + '\0' + name;
    if (origins.has(key)) return origins.get(key);
    origins.set(key, null);
    const mod = inspect(file);
    function follow(edge) {
      const next = resolve(file, edge.from);
      if (!next) return null;
      const found = origin(next, edge.name ?? name);
      return found && edge.type ? { ...found, type: true } : found;
    }
    let result;
    if (mod.broken) result = null;
    else if (mod.exports.has(name)) {
      const edge = mod.exports.get(name);
      if (edge?.local) result = { file, name };
      else result = edge && mod.pure ? follow(edge) ?? null : null;
    } else if (name !== 'default') {
      for (const edge of mod.stars) {
        const found = follow(edge);
        if (found === undefined) continue;
        if (
          !found ||
          !mod.pure ||
          (result &&
            (result.file !== found.file ||
              result.name !== found.name ||
              !!result.type !== !!found.type))
        ) {
          result = null;
          break;
        }
        result = found;
      }
    }
    origins.set(key, result);
    return result;
  }
  return {
    display,
    parse,
    resolve,
    direct,
    isProjectRoot,
    needsPublicEntry,
    paths,
    inspect,
    safe,
    origin,
    preservesEvaluation,
    mocked,
  };
}
