import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const slash = (value) => value.split(path.sep).join('/');
const baseOf = (opts) => opts.baseUrl ?? opts.pathsBasePath;
const native = (file) => file && path.resolve(file);

export function readOptions(ts, config, edits) {
  const fail = (error) => {
    throw new Error(
      config + ' ' + ts.flattenDiagnosticMessageText(error.messageText, '\n')
    );
  };
  const parsed = ts.getParsedCommandLineOfConfigFile(
    config,
    {},
    {
      ...ts.sys,
      readDirectory: () => [],
      readFile: (file) =>
        edits?.get(path.resolve(file))?.after ?? ts.sys.readFile(file),
      onUnRecoverableConfigFileDiagnostic: fail,
    }
  );
  const error = parsed.errors.find((d) => ![18002, 18003].includes(d.code));
  if (error) fail(error);
  return parsed.options;
}

// Edit only compilerOptions.paths. Re-serializing the config would discard
// comments and change unrelated settings, including in inherited configs.
function insertPaths(ts, file, before, entries) {
  const ast = ts.parseJsonText(file, before);
  function get(obj, name) {
    const props = obj?.properties?.filter((p) => p.name?.text === name);
    return props?.length === 1 && props[0].initializer;
  }
  const obj = get(
    get(ast.statements[0].expression, 'compilerOptions'),
    'paths'
  );
  if (!obj?.properties?.length)
    throw new Error('Cannot safely edit paths in ' + file);
  const props = obj.properties;
  const last = props.at(-1);
  const close = obj.end - 1;
  const nl = before.includes('\r\n') ? '\r\n' : '\n';
  const line = before.lastIndexOf('\n', close) + 1;
  const multiline = line > last.end && !before.slice(line, close).trim();
  const indent = multiline
    ? before
        .slice(
          before.lastIndexOf('\n', last.getStart(ast)) + 1,
          last.getStart(ast)
        )
        .match(/^\s*/)[0]
    : ' ';
  const rows = [...entries]
    .sort()
    .map(
      ([key, value]) =>
        indent + JSON.stringify(key) + ': ' + JSON.stringify([value])
    );
  const pos = multiline ? line : close;
  return (
    before.slice(0, last.end) +
    (props.hasTrailingComma ? '' : ',') +
    before.slice(last.end, pos) +
    rows.join(multiline ? ',' + nl : ',') +
    (props.hasTrailingComma ? ',' : '') +
    (multiline ? nl : '') +
    before.slice(pos)
  );
}

function matches(pattern, spec) {
  const [prefix, suffix] = pattern.split('*');
  return suffix === undefined
    ? pattern === spec
    : prefix.length > 0 && spec.startsWith(prefix) && spec.endsWith(suffix);
}

export function libraryPaths(ts, root, configs, display, options, modeOf) {
  const additions = new Map(),
    owners = new Map(),
    bases = new Map(),
    manifests = new Map();
  function owner(opts) {
    if (!owners.has(opts)) {
      const candidates = [
        opts.configFilePath,
        ...(opts.configFile?.extendedSourceFiles ?? []),
      ]
        .map(native)
        .filter(
          (file) =>
            configs.has(file) &&
            path.dirname(file) === native(opts.pathsBasePath)
        )
        .filter((file) => {
          const raw = ts.readConfigFile(file, ts.sys.readFile).config;
          return (
            JSON.stringify(raw?.compilerOptions?.paths) ===
            JSON.stringify(opts.paths)
          );
        });
      const file = candidates.length === 1 ? candidates[0] : undefined;
      owners.set(opts, file);
      if (file && !bases.has(file))
        bases.set(file, native(baseOf(readOptions(ts, file))));
    }
    return owners.get(opts);
  }
  function manifest(file) {
    const dir = path.dirname(file);
    if (dir === root || dir === path.dirname(dir)) return;
    if (!manifests.has(dir)) {
      const json = path.join(dir, 'package.json');
      manifests.set(
        dir,
        existsSync(json)
          ? { pkg: JSON.parse(readFileSync(json, 'utf8')), dir }
          : manifest(dir)
      );
    }
    return manifests.get(dir);
  }
  function exposed(opts, spec, target, importer) {
    if (!importer)
      return Object.keys(opts.paths ?? {}).some((pattern) =>
        matches(pattern, spec)
      );

    // A source alias is insufficient for a buildable project. Require an
    // explicit package export and resolve it again without paths or declarations.
    const { pkg, dir } = manifest(target) ?? {};
    if (!pkg?.name || !spec.startsWith(pkg.name + '/')) return false;
    const kind =
      modeOf(importer) ??
      (opts.module === ts.ModuleKind.CommonJS
        ? ts.ModuleKind.CommonJS
        : ts.ModuleKind.ESNext);
    const entry = pkg.exports?.['.' + spec.slice(pkg.name.length)];
    const condition = kind === ts.ModuleKind.CommonJS ? 'require' : 'import';
    const runtime =
      typeof entry === 'string' ? entry : entry?.[condition] ?? entry?.default;
    if (typeof runtime !== 'string' || !runtime.startsWith('./')) return false;
    const file = path.resolve(dir, runtime);
    if (
      !file.startsWith(dir + path.sep) ||
      (file !== target && !/\.[cm]?js$/.test(file))
    )
      return false;
    const result = ts.resolveModuleName(
      spec,
      importer,
      {
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
        noDtsResolution: true,
        allowJs: true,
      },
      ts.sys,
      undefined,
      undefined,
      kind
    );
    return native(result.resolvedModule?.resolvedFileName) === file;
  }

  // An existing public subpath may have a shorter name than the source path,
  // e.g. @org/ui/button for libs/ui/src/lib/button.ts. Verify it in direct().
  function* aliases(key, base, values, target) {
    if (typeof values !== 'string') {
      for (const value of Object.values(values ?? {}))
        yield* aliases(key, base, value, target);
      return;
    }
    const [prefix, suffix] = slash(path.resolve(base, values)).split('*');
    for (const name of [slash(target).replace(/\.[^.]+$/, ''), slash(target)]) {
      if (suffix === undefined) {
        if (prefix === name && !key.includes('*')) yield key;
      } else if (name.startsWith(prefix) && name.endsWith(suffix)) {
        yield key.replace(
          '*',
          name.slice(prefix.length, name.length - suffix.length)
        );
      }
    }
  }
  function* existing(opts, old, target) {
    for (const [key, values] of Object.entries(opts.paths ?? {})) {
      if (key.startsWith(old + '/'))
        yield* aliases(key, baseOf(opts), values, target);
    }
    const { pkg, dir } = manifest(target) ?? {};
    if (pkg?.name === old) {
      for (const [key, values] of Object.entries(pkg.exports ?? {}))
        if (key.startsWith('./'))
          yield* aliases(old + key.slice(1), dir, values, target);
    }
  }

  // Build one mapping per workspace library, never a workspace-wide catch-all.
  // The import itself always names one file. Stage only successful statements.
  function propose({ file, old, barrel, target, sub, opts, mode }, pending) {
    if (
      !opts.paths ||
      !Object.keys(opts.paths).some((key) => matches(key, old)) ||
      !baseOf(opts) ||
      manifest(barrel)?.pkg.exports !== undefined ||
      !sub ||
      sub.startsWith('../') ||
      sub === '..' ||
      /[*\\]/.test(old + sub)
    )
      return;
    const config = owner(opts);
    const key = old + '/*',
      spec = old + '/' + sub;
    if (
      !config ||
      Object.hasOwn(opts.paths, key) ||
      Object.hasOwn(opts.paths, spec)
    )
      return;
    const resolve = (settings) =>
      ts.resolveModuleName(
        spec,
        file,
        settings,
        ts.sys,
        undefined,
        undefined,
        mode
      ).resolvedModule;
    // Avoid changing the meaning of an existing import or escaping a library.
    if (resolve(opts)) return;
    // A consumer can override baseUrl. A shared mapping must work relative
    // to its owner's base and also resolve in this particular consumer.
    const dir =
      slash(path.relative(bases.get(config), path.dirname(barrel))) || '.';
    const value =
      (dir === '.' || dir.startsWith('../') ? dir : './' + dir) + '/*';
    const existing = additions.get(config)?.get(key);
    if (existing && existing !== value) return;
    const planned = { ...opts, paths: { ...opts.paths, [key]: [value] } };
    if (native(resolve(planned)?.resolvedFileName) !== target) return;
    pending.push({
      config,
      key,
      value,
      file,
      spec,
      target,
      mode,
      project: opts.configFilePath,
    });
    return spec;
  }

  const verify = [];
  function accept(pending) {
    for (const item of pending) {
      const { config, key, value } = item;
      if (!additions.has(config)) additions.set(config, new Map());
      additions.get(config).set(key, value);
      verify.push(item);
    }
  }

  function plan(edits, readers, blocked) {
    const mappings = [];
    for (const [file, entries] of additions) {
      const before = readFileSync(file, 'utf8');
      const after = insertPaths(ts, file, before, entries);
      edits.set(file, { before, after });
      for (const [alias, target] of entries)
        mappings.push({ file: display(file), alias, target });
    }
    // Read the actual JSONC edits back through each consumer's extends chain
    // before any writes. This catches shadowed paths and conflicting baseUrls.
    if (!mappings.length) return mappings;
    const planned = new Map();
    function resolve(project, file, spec, mode) {
      if (!planned.has(project))
        planned.set(project, readOptions(ts, project, edits));
      return ts.resolveModuleName(
        spec,
        file,
        planned.get(project),
        ts.sys,
        undefined,
        undefined,
        mode
      ).resolvedModule?.resolvedFileName;
    }
    for (const { project, file, spec, mode, target } of verify) {
      if (native(resolve(project, file, spec, mode)) !== target)
        throw new Error('Cannot verify ' + spec + ' in ' + display(file));
    }
    // A more specific wildcard can hide a secondary entry point resolved by
    // an older mapping such as @org/*, even outside the requested edit scope.
    const prefixes = new Set(mappings.map((m) => m.alias.slice(0, -2)));
    for (const file of readers) {
      const text = readFileSync(file, 'utf8');
      for (const { fileName: spec } of ts.preProcessFile(text, true, true)
        .importedFiles) {
        if (spec.startsWith('.')) continue;
        const parts = spec.split('/');
        parts.pop();
        while (parts.length && !prefixes.has(parts.join('/'))) parts.pop();
        if (!parts.length) continue;
        const { opts, cache } = options(file);
        if (!opts.paths || !additions.has(owner(opts))) continue;
        const mode = modeOf(file);
        const prev = ts.resolveModuleName(
          spec,
          file,
          opts,
          ts.sys,
          cache,
          undefined,
          mode
        ).resolvedModule?.resolvedFileName;
        if (
          prev &&
          native(prev) !==
            native(resolve(opts.configFilePath, file, spec, mode))
        )
          blocked.push(
            display(file) + ' would resolve ' + spec + ' differently'
          );
      }
    }
    return mappings;
  }
  return { existing, exposed, propose, accept, plan };
}
