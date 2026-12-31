import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, matchesGlob, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';
import { getBindingIdentifiers, traverseFast } from '@babel/types';
import {
  activateCore,
  assertDefined,
  createCoreRegistries,
  isRecord,
  type CoreRegistries,
  type Schema,
  type SchemaField,
} from '@three-studio/core';
import { createBackendRegistries } from '@three-studio/project';
import { describe, expect, it } from 'vitest';
import { inOrder, manifestOf, manifestsIn, type Manifest } from '../tools/packages/manifests.ts';
import {
  KERNEL_TSCONFIG_PATHS,
  MODULES,
  MODULE_PARTS,
  WORKSPACE_PACKAGE_NAMES,
  workspaceAliases,
} from '../workspace-aliases';
import { packageOf, specifiersIn } from './specifiers';

/*
 * The layering, asserted rather than documented.
 *
 * These rules are cheap to keep and expensive to restore once broken: they are
 * what makes a build for the web a plain bundle of @three-studio/runtime rather than
 * a refactor, and what lets `packages/core` be published on its own.
 *
 * This replaces a regex scan that looked at `packages/{core,runtime}/src` and
 * nothing else. What it could not see, it did not report: whether the editor
 * reaches into `apps/`, whether `core` reaches into `runtime`, and — because a
 * text scan has no graph — any import cycle at all. There were four.
 */

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

// ---------------------------------------------------------------- the sources

/**
 * Every directory the rules cover: the source *and* the tests of every package
 * and every app, and every tool.
 *
 * Read from disk rather than listed, so a new app is covered the day it appears
 * rather than the day someone remembers this file. A tool has no `src/` and
 * `test/` split — the performance harness is code throughout — so its whole
 * folder is read. It falls in the app layer: it may import everything below.
 * A module is read like a package, and each of its parts falls in its layer; so
 * do the samples the packages' tests share.
 */
function scannedRoots(): string[] {
  const packages = WORKSPACE_PACKAGE_NAMES.map((name) => join(repoRoot, 'packages', name));
  const modules = MODULES.map(({ id }) => join(repoRoot, 'modules', id));
  const apps = readdirSync(join(repoRoot, 'apps')).map((name) => join(repoRoot, 'apps', name));
  const tools = readdirSync(join(repoRoot, 'tools')).map((name) => join(repoRoot, 'tools', name));
  const code = [...packages, ...modules, ...apps].flatMap((base) => [join(base, 'src'), join(base, 'test')]);
  return [...code, ...tools, join(repoRoot, 'test/samples')].filter((dir) => existsSync(dir) && statSync(dir).isDirectory());
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

const files = scannedRoots().flatMap(sourceFiles).sort();

// ------------------------------------------------------------ the specifiers

function specifiers(file: string): string[] {
  return specifiersIn(readFileSync(file, 'utf8'));
}

// ------------------------------------------------------------- the resolution

/** What a bundler tries, in order, for a specifier that named no extension. */
const CANDIDATES = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];

function existingFile(base: string): string | null {
  for (const suffix of CANDIDATES) {
    const path = base + suffix;
    if (existsSync(path) && statSync(path).isFile()) return path;
  }
  return null;
}

/*
 * Vite's `@` alias for the desktop renderer, which is the one alias not in
 * `workspace-aliases.ts` because it is local to that app. It is mirrored here
 * rather than shared: a root module has no business holding a path inside one
 * app. See `apps/desktop/electron.vite.config.ts`.
 */
const RENDERER_ALIAS = {
  find: /^@\/(.*)$/,
  replacement: join(repoRoot, 'apps/desktop/src/renderer/src', '$1'),
};

type Resolution =
  | { kind: 'file'; path: string }
  /** A package, or a file that is not code — a stylesheet. Not a node. */
  | { kind: 'external' }
  | { kind: 'unresolved' };

/**
 * Where a specifier points, by the same rules the bundlers use.
 *
 * The workspace aliases are applied exactly as `vitest.config.ts` and the two
 * Vite configs apply them — the same array, `$1` and all — so this graph cannot
 * drift from what actually gets bundled.
 */
function resolveSpecifier(from: string, spec: string): Resolution {
  let base: string | null = null;
  if (spec.startsWith('.')) base = resolve(dirname(from), spec);
  else {
    for (const alias of [...workspaceAliases, RENDERER_ALIAS]) {
      if (alias.find.test(spec)) {
        base = spec.replace(alias.find, alias.replacement);
        break;
      }
    }
  }
  // A bare specifier: three, react, node:fs. Nothing this file has to say.
  if (base === null) return { kind: 'external' };

  const path = existingFile(base);
  if (path === null) return { kind: 'unresolved' };
  return /\.tsx?$/.test(path) ? { kind: 'file', path } : { kind: 'external' };
}

/**
 * file -> the files it imports. Both are absolute paths.
 *
 * Declared read-only because it is: built here, once, and only read by the
 * rules below. Without the type, a `new Map` at a module's top level reads as
 * state that somebody fills later, and is counted as such.
 */
const graph: ReadonlyMap<string, readonly string[]> = new Map(
  files.map((file) => [
    file,
    [
      ...new Set(
        specifiers(file)
          .map((spec) => resolveSpecifier(file, spec))
          .flatMap((hit) => (hit.kind === 'file' ? [hit.path] : [])),
      ),
    ],
  ]),
);

const show = (file: string): string => relative(repoRoot, file);

/** Every import of the tree: the file it is in, and what it names. */
const imported = files.flatMap((file) => specifiers(file).map((spec) => [show(file), spec] as const));

// ----------------------------------------------------------------- the layers

/*
 * The kernel order: which kernel packages each layer may import, besides its
 * own. That single table is every layer rule at once: core reaches nothing,
 * host-api and runtime reach core and nothing else — runtime is what a
 * built game ships, and the desktop app's windows are none of its business
 * —, project reaches core and host-api, whose payloads it answers with, the kit
 * reaches no kernel package — it draws what it is handed, and knows no
 * document, no world and no host —, the editor reaches what it builds on, and
 * no package reaches an app.
 *
 * A table and not a depth, because the packages no longer stand in one line:
 * host-api and runtime are side by side, and neither may reach the other. Nor
 * may the editor or the runtime reach project: it is files on a disk, and a
 * window has none, nor has a game.
 *
 * `backend` and `player` are no packages, but parts of a module: the first runs
 * in the main process, over the open project, and only an app reaches one; the
 * second is a script the player's page runs beside the game, which its module
 * builds by itself and nothing imports.
 *
 * Nothing is said about one app reaching another, because nothing has ever
 * needed to say it. A rule with no violation to prevent is a rule that gets
 * deleted the first time it is inconvenient.
 */
const LAYERS = ['core', 'host-api', 'project', 'runtime', 'ui', 'editor', 'backend', 'player', 'app'] as const;
type Layer = (typeof LAYERS)[number];

const MAY_IMPORT: Readonly<Record<Layer, readonly Layer[]>> = {
  core: [],
  'host-api': ['core'],
  project: ['core', 'host-api'],
  runtime: ['core'],
  ui: [],
  editor: ['core', 'host-api', 'runtime', 'ui'],
  backend: ['core', 'host-api', 'project'],
  player: ['core', 'runtime'],
  // A test is of this layer, and may read any part it checks.
  app: ['core', 'host-api', 'project', 'runtime', 'ui', 'editor', 'backend', 'player'],
};

/** Whether a file of the layer named `from` may import one of `to`'s. A name that is no layer may import nothing. */
function mayImport(from: string, to: string): boolean {
  const layer = LAYERS.find((known) => known === from);
  return from === to || (layer !== undefined && MAY_IMPORT[layer].some((allowed) => allowed === to));
}

/** The layer of a file, by its path from the repository's root. */
function layerOf(path: string): Layer {
  for (const layer of LAYERS) {
    if (path.startsWith(`packages/${layer}/`)) return layer;
  }
  // A module's part sits in the layer it is named after, so the one table
  // holds a module's core off the runtime exactly as it holds the kernel's.
  // Its tests, like any test, may reach everything.
  const part = /^modules\/[^/]+\/src\/([^/]+)\//.exec(path)?.[1];
  // So does a sample, named after the package whose tests take it.
  const sample = /^test\/samples\/([^/]+)\.ts$/.exec(path)?.[1];
  return LAYERS.find((layer) => layer === part || layer === sample) ?? 'app';
}

/** The imports that break the kernel order, a line each. Paths are from the repository's root. */
function layerProblems(imports: readonly (readonly [from: string, to: string])[]): string[] {
  const problems: string[] = [];
  for (const [file, target] of imports) {
    const from = layerOf(file);
    const to = layerOf(target);
    if (!mayImport(from, to)) problems.push(`${from}: ${file} -> ${to}: ${target}`);
  }
  return problems;
}

/** What the sources under `folder` import that `allowed` does not match, a line each. */
function strayImports(folder: string, allowed: RegExp, imports: readonly (readonly [file: string, spec: string])[]): string[] {
  return imports.filter(([file, spec]) => file.startsWith(folder) && !allowed.test(spec)).map(([file, spec]) => `${file} -> ${spec}`);
}

/** The imports that take no name, and so are made for what the file does, a line each. */
function effectImports(sources: readonly (readonly [file: string, source: string])[]): string[] {
  return sources.flatMap(([file, source]) =>
    parse(source, { sourceType: 'module', plugins: ['typescript'] }).program.body.flatMap((statement) =>
      statement.type === 'ImportDeclaration' && statement.specifiers.length === 0 && statement.importKind !== 'type'
        ? [`${file} -> ${statement.source.value}`]
        : [],
    ),
  );
}

/** The values an entry exports: its types are not among them, a class given as a type included. */
function exportedValues(source: string): string[] {
  return parse(source, { sourceType: 'module', plugins: ['typescript'] }).program.body.flatMap((statement) => {
    if (statement.type === 'ExportAllDeclaration') throw new Error(`exports everything ${statement.source.value} does`);
    if (statement.type !== 'ExportNamedDeclaration' || statement.exportKind === 'type') return [];
    const declared = statement.declaration == null ? [] : Object.keys(getBindingIdentifiers(statement.declaration, false, true));
    const named = statement.specifiers.flatMap((specifier) =>
      specifier.type !== 'ExportSpecifier' || specifier.exportKind === 'type'
        ? []
        : [specifier.exported.type === 'Identifier' ? specifier.exported.name : specifier.exported.value],
    );
    return [...declared, ...named];
  });
}

/** The values a source imports or passes on, each with the specifier it names: `package#name`. */
function importedValues(file: string, source: string): string[] {
  const { body } = parse(source, { sourceType: 'module', plugins: file.endsWith('x') ? ['typescript', 'jsx'] : ['typescript'] }).program;
  return body.flatMap((statement) => {
    if (statement.type === 'ImportDeclaration' && statement.importKind !== 'type') {
      return statement.specifiers.flatMap((specifier) =>
        specifier.type !== 'ImportSpecifier' || specifier.importKind === 'type'
          ? []
          : [`${statement.source.value}#${specifier.imported.type === 'Identifier' ? specifier.imported.name : specifier.imported.value}`],
      );
    }
    if (statement.type === 'ExportNamedDeclaration' && statement.source != null && statement.exportKind !== 'type') {
      const from = statement.source.value;
      return statement.specifiers.flatMap((specifier) =>
        specifier.type !== 'ExportSpecifier' || specifier.exportKind === 'type' ? [] : [`${from}#${specifier.local.name}`],
      );
    }
    return [];
  });
}

/** The values a package's entry exports that no source outside its folder imports by the package's name, a line each. */
function unimportedValues(
  entries: readonly { readonly name: string; readonly folder: string; readonly source: string }[],
  sources: readonly (readonly [file: string, source: string])[],
): string[] {
  const importers = new Map<string, string[]>();
  for (const [file, source] of sources) {
    for (const value of importedValues(file, source)) importers.set(value, [...(importers.get(value) ?? []), file]);
  }
  return entries.flatMap(({ name, folder, source }) =>
    exportedValues(source)
      .map((value) => `${name}#${value}`)
      .filter((value) => !(importers.get(value) ?? []).some((file) => !file.startsWith(folder))),
  );
}

describe('the layers keep the kernel order', () => {
  it('reports a package that imports one it does not build on', () => {
    expect(
      layerProblems([
        ['packages/host-api/src/channels.ts', 'packages/runtime/src/index.ts'],
        ['packages/runtime/src/game/Game.ts', 'packages/host-api/src/index.ts'],
        ['packages/core/src/ids.ts', 'packages/editor/src/index.ts'],
        ['packages/editor/src/App.tsx', 'apps/desktop/src/main/ipc.ts'],
        ['packages/ui/src/Menu.tsx', 'packages/core/src/index.ts'],
        ['modules/sparks/src/runtime/index.ts', 'packages/ui/src/index.ts'],
        ['packages/project/src/project.ts', 'packages/editor/src/index.ts'],
        ['packages/editor/src/App.tsx', 'packages/project/src/index.ts'],
        ['modules/sparks/src/backend/index.ts', 'packages/runtime/src/index.ts'],
        ['modules/sparks/src/host-api/index.ts', 'packages/project/src/index.ts'],
        ['packages/core/test/prefab.test.ts', 'test/samples/runtime.ts'],
      ]),
    ).toEqual([
      'host-api: packages/host-api/src/channels.ts -> runtime: packages/runtime/src/index.ts',
      'runtime: packages/runtime/src/game/Game.ts -> host-api: packages/host-api/src/index.ts',
      'core: packages/core/src/ids.ts -> editor: packages/editor/src/index.ts',
      'editor: packages/editor/src/App.tsx -> app: apps/desktop/src/main/ipc.ts',
      'ui: packages/ui/src/Menu.tsx -> core: packages/core/src/index.ts',
      'runtime: modules/sparks/src/runtime/index.ts -> ui: packages/ui/src/index.ts',
      'project: packages/project/src/project.ts -> editor: packages/editor/src/index.ts',
      'editor: packages/editor/src/App.tsx -> project: packages/project/src/index.ts',
      'backend: modules/sparks/src/backend/index.ts -> runtime: packages/runtime/src/index.ts',
      'host-api: modules/sparks/src/host-api/index.ts -> project: packages/project/src/index.ts',
      'core: packages/core/test/prefab.test.ts -> runtime: test/samples/runtime.ts',
    ]);
  });

  it('lets each layer import its own and what it builds on, and an app anything', () => {
    expect(
      layerProblems([
        ['packages/host-api/src/bridge.ts', 'packages/core/src/index.ts'],
        ['packages/editor/src/platform.ts', 'packages/host-api/src/index.ts'],
        ['modules/sparks/src/editor/index.ts', 'packages/host-api/src/index.ts'],
        ['apps/desktop/src/preload/index.ts', 'packages/host-api/src/index.ts'],
        ['packages/editor/src/App.tsx', 'packages/ui/src/index.ts'],
        ['modules/sparks/src/editor/index.ts', 'packages/ui/src/index.ts'],
        ['apps/desktop/src/renderer/src/main.tsx', 'packages/ui/src/index.ts'],
        ['packages/project/src/scenes.ts', 'packages/host-api/src/index.ts'],
        ['apps/desktop/src/main/index.ts', 'packages/project/src/index.ts'],
        ['modules/sparks/src/backend/index.ts', 'packages/project/src/index.ts'],
        ['modules/sparks/src/host-api/index.ts', 'packages/host-api/src/index.ts'],
        ['apps/desktop/src/main/index.ts', 'modules/sparks/src/backend/index.ts'],
        ['packages/runtime/test/world.test.ts', 'test/samples/core.ts'],
      ]),
    ).toEqual([]);
  });

  it('finds none in the tree', () => {
    expect(layerProblems([...graph].flatMap(([file, imports]) => imports.map((target) => [show(file), show(target)] as const)))).toEqual([]);
  });

  it('keeps core dependency-free, not merely workspace-free', () => {
    // Stronger than the layer rule and separate from it: core's source may name
    // nothing but a relative path and `node:`. Its published build resolves
    // through node_modules like any consumer's would, so a third-party import
    // here is a dependency someone else has to install.
    expect(strayImports('packages/core/src/', /^(\.|node:)/, imported)).toEqual([]);
  });

  it('reports an import made for its effect, however it is written', () => {
    expect(
      effectImports([
        ['packages/core/src/a.ts', "import './register';"],
        ['packages/core/src/b.ts', "import {} from './register';"],
        ['packages/core/src/c.ts', "import { register } from './register';\nimport type {} from './types';\n// import './told';"],
      ]),
    ).toEqual(["packages/core/src/a.ts -> ./register", "packages/core/src/b.ts -> ./register"]);
  });

  it('makes no import for its effect in core, which says it has none', () => {
    // `sideEffects: false` lets a bundler drop what a script does not use of
    // core: a file imported for what it does would be dropped with it, unsaid.
    const manifest: unknown = JSON.parse(readFileSync(join(repoRoot, 'packages/core/package.json'), 'utf8'));
    expect(manifest).toMatchObject({ sideEffects: false });
    const sources = files.map((file) => [show(file), readFileSync(file, 'utf8')] as const).filter(([file]) => file.startsWith('packages/core/src/'));
    expect(effectImports(sources)).toEqual([]);
  });

  it('keeps host-api to core: its sources import nothing else', () => {
    // The same reason as core's: the main process, the preload and the editor
    // all install it, and the preload bundles it whole into every window.
    expect(strayImports('packages/host-api/src/', /^(\.|@three-studio\/core$)/, imported)).toEqual([]);
  });

  it('lets a package reach another by its entry point alone, which is all npm gives who installs it', () => {
    const sources = imported.filter(([file]) => /^packages\/[^/]+\/src\//.test(file));

    expect(strayImports('packages/project/', /^(?!@three-studio\/[^/]+\/)/, [['packages/project/src/scenes.ts', '@three-studio/core/ids']])).toEqual([
      'packages/project/src/scenes.ts -> @three-studio/core/ids',
    ]);
    expect(strayImports('packages/', /^(?!@three-studio\/[^/]+\/)/, sources)).toEqual([]);
  });

  it('reports a value an entry exports that nothing outside its package imports', () => {
    const entry = (source: string) => [{ name: '@three-studio/core', folder: 'packages/core/', source }];
    const said = (source: string, ...sources: [string, string][]) => unimportedValues(entry(source), sources);
    const user = 'modules/sparks/src/core/index.ts';

    expect(said('export { a } from "./a"; export const b = 1;')).toEqual(['@three-studio/core#a', '@three-studio/core#b']);
    expect(said('export { a } from "./a";', [user, "import { a as mine } from '@three-studio/core';"])).toEqual([]);
    // Its own test reads the file, and a name in another package is another's.
    expect(said('export { a } from "./a";', ['packages/core/test/a.test.ts', "import { a } from '@three-studio/core';"])).toHaveLength(1);
    expect(said('export { a } from "./a";', [user, "import { a } from '@three-studio/runtime';"])).toHaveLength(1);
    // A type stays, imported or not: a published declaration names it. A class
    // only ever named as one is exported as one.
    expect(said('export { type A } from "./a"; export type { B } from "./b"; export interface C {}')).toEqual([]);
    expect(said('export { A } from "./a";', [user, "import { type A } from '@three-studio/core';"])).toHaveLength(1);
    expect(() => said('export * from "./a";')).toThrow('exports everything');
  });

  it('exports of a kernel package the values something outside it imports, and no other', () => {
    // A name of an entry is a promise to who installed the package, and a
    // second door to what it opens: `project` once gave the functions behind
    // `Project`, a way to write a project's files past its queue. What nothing
    // outside asks for is neither.
    const entries = LAYERS.filter((layer) => existsSync(join(repoRoot, 'packages', layer))).map((layer) => ({
      name: `@three-studio/${layer}`,
      folder: `packages/${layer}/`,
      source: readFileSync(join(repoRoot, `packages/${layer}/src/index.ts`), 'utf8'),
    }));
    const sources = [...new Set([...files, ...sourceFiles(join(repoRoot, 'test'))])]
      .map((file) => [show(file), readFileSync(file, 'utf8')] as const)
      .filter(([, source]) => source.includes('@three-studio/'));

    expect(unimportedValues(entries, sources)).toEqual([]);
  });

  it('resolves every import it claims to have read', () => {
    // The graph is only worth its assertions if it is complete. A specifier that
    // looks internal and resolves to nothing is either a broken import or a hole
    // in the resolver above, and both are worth failing over. All but what
    // `tools/packages/outside.ts` puts in the project outside, where these run:
    // the lists of the modules' parts its roots loop over, and a README's page.
    const written = (path: string, spec: string): boolean =>
      path.startsWith('tools/packages/outside/') && /^(\.\.?\/modules\/\w+\.ts|\.\/main\.js)$/.test(spec);
    const offenders: string[] = [];
    for (const file of files) {
      for (const spec of specifiers(file)) {
        if (resolveSpecifier(file, spec).kind === 'unresolved' && !written(show(file), spec)) {
          offenders.push(`${show(file)} -> ${spec}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

// ------------------------------------------------------- the outside libraries

const RENDERER = 'apps/desktop/src/renderer/**';
const PLAYER = 'apps/player/src/**';
const EDITOR_PARTS = 'modules/*/src/editor/**';
/** The one folder that knows the physics engine: see *The solver's folder*. */
const SOLVER = 'modules/physics/src/runtime/rapier/';

/**
 * Every outside library, and the sources that import it.
 *
 * One table, which refuses what it does not list: a library is chosen once, for
 * every package and every module, and stays behind the folders written here.
 * Replacing it rewrites those folders and nothing else, and nobody comes to lean
 * on a second of its features. A module that moves one takes its line along.
 *
 * Node is in it, since neither a window nor a game has any: a source of theirs
 * that imports it compiles, is bundled as an empty module, and throws in use.
 */
const LIBRARIES: ReadonlyMap<string, readonly string[]> = new Map([
  ['node:', ['packages/core/src/**', 'packages/project/src/**', 'modules/*/src/backend/**', 'apps/desktop/src/main/**', 'apps/cli/src/**']],
  ['three', ['packages/runtime/src/**', 'packages/editor/src/**', 'modules/*/src/runtime/**', EDITOR_PARTS, RENDERER, PLAYER]],
  ['react', ['packages/ui/src/**', 'packages/editor/src/**', EDITOR_PARTS, RENDERER]],
  ['lucide-react', ['packages/ui/src/**', 'packages/editor/src/**', EDITOR_PARTS, RENDERER]],
  ['react-dom', ['packages/ui/src/**', RENDERER]],
  ['zustand', ['packages/editor/src/**', EDITOR_PARTS]],
  ['immer', ['packages/editor/src/**']],
  ['tweakpane', ['packages/editor/src/inspector/**']],
  ['@tweakpane/core', ['packages/editor/src/inspector/**']],
  // Its types reach what a saved layout is, which the layout service reads.
  ['dockview-react', ['packages/editor/src/shell/**', 'packages/editor/src/services/layout.ts']],
  ['qr', ['modules/devices/src/editor/**']],
  ['@dimforge/rapier3d-compat', [`${SOLVER}**`]],
  ['nipplejs', ['modules/player-controller/src/runtime/**']],
  // Each brings a native binary or a WASM module, for one thing the project does.
  ['sharp', ['packages/project/src/images/**']],
  ['esbuild', ['modules/scripting/src/backend/**']],
  ['meshoptimizer', ['modules/render3d/src/backend/**']],
  ['electron', ['apps/desktop/**']],
  ['@fontsource-variable/inter', [RENDERER]],
]);

/**
 * The two whose folders hold for tests and tools as well, which import any other
 * as they need. A test reads the solver as a behaviour does, through the physics'
 * API: whoever holds a Rapier body can move it behind the back of what the world
 * says drives it. And what is no window runs wherever Node does, with nothing
 * standing in for Electron: a build made on a machine with no screen is the
 * editor's own code.
 */
const HELD_IN_TESTS: readonly string[] = ['@dimforge/rapier3d-compat', 'electron'];

/** The library a specifier names; `null` for a file of the repository's, whose rules are the layers' and the modules'. */
function libraryOf(spec: string): string | null {
  if (/^(\.|@\/|@three-studio\/)/.test(spec)) return null;
  return spec.startsWith('node:') ? 'node:' : packageOf(spec);
}

/** What is imported that the table does not give to that file, a line each. */
function libraryProblems(imports: readonly (readonly [file: string, spec: string])[]): string[] {
  return imports.flatMap(([file, spec]) => {
    const library = libraryOf(spec);
    if (library === null || (!file.includes('/src/') && !HELD_IN_TESTS.includes(library))) return [];
    const folders = LIBRARIES.get(library);
    if (folders === undefined) return [`${file} -> ${spec}: ${library} is not in the table of libraries`];
    return folders.some((folder) => matchesGlob(file, folder)) ? [] : [`${file} -> ${spec}: ${library} is for ${folders.join(', ')}`];
  });
}

describe('the outside libraries', () => {
  it('reports one the table does not list, and one imported from outside its folders', () => {
    expect(
      libraryProblems([
        ['packages/project/src/project.ts', 'chokidar'],
        ['packages/project/src/assets/x.ts', 'sharp'],
        ['packages/project/src/import/x.ts', 'meshoptimizer/encoder'],
        ['packages/editor/src/panels/x.tsx', 'dockview-react'],
        ['packages/editor/src/services/scene.ts', 'dockview-react'],
        ['packages/runtime/src/input/x.ts', 'nipplejs'],
        ['modules/sparks/src/core/index.ts', 'three/webgpu'],
        ['packages/ui/src/Menu.tsx', 'node:path'],
      ]),
    ).toEqual([
      'packages/project/src/project.ts -> chokidar: chokidar is not in the table of libraries',
      'packages/project/src/assets/x.ts -> sharp: sharp is for packages/project/src/images/**',
      'packages/project/src/import/x.ts -> meshoptimizer/encoder: meshoptimizer is for modules/render3d/src/backend/**',
      'packages/editor/src/panels/x.tsx -> dockview-react: dockview-react is for packages/editor/src/shell/**, packages/editor/src/services/layout.ts',
      'packages/editor/src/services/scene.ts -> dockview-react: dockview-react is for packages/editor/src/shell/**, packages/editor/src/services/layout.ts',
      'packages/runtime/src/input/x.ts -> nipplejs: nipplejs is for modules/player-controller/src/runtime/**',
      `modules/sparks/src/core/index.ts -> three/webgpu: three is for ${LIBRARIES.get('three')?.join(', ')}`,
      `packages/ui/src/Menu.tsx -> node:path: node: is for ${LIBRARIES.get('node:')?.join(', ')}`,
    ]);
  });

  it('lets each into its folders, a test import what it checks with, and a file of the repository be', () => {
    expect(
      libraryProblems([
        ['packages/project/src/images/deep/x.ts', 'sharp'],
        ['packages/editor/src/services/layout.ts', 'dockview-react'],
        ['modules/sparks/src/runtime/system.ts', 'three/tsl'],
        ['modules/sparks/src/backend/index.ts', 'node:fs/promises'],
        ['packages/project/test/images.test.ts', 'sharp'],
        ['tools/perf/run.ts', 'vitest'],
        ['apps/desktop/src/renderer/src/main.tsx', '@/launcher'],
        ['packages/editor/src/App.tsx', '@three-studio/ui'],
      ]),
    ).toEqual([]);
  });

  it('holds Rapier and Electron to their folders in tests and tools too', () => {
    expect(
      libraryProblems([
        ['modules/physics/test/x.test.ts', '@dimforge/rapier3d-compat'],
        ['tools/x.ts', 'electron/main'],
        ['apps/desktop/test/windows.test.ts', 'electron'],
      ]),
    ).toEqual([
      `modules/physics/test/x.test.ts -> @dimforge/rapier3d-compat: @dimforge/rapier3d-compat is for ${SOLVER}**`,
      'tools/x.ts -> electron/main: electron is for apps/desktop/**',
    ]);
  });

  it('finds none in the tree, and lists none that nothing imports', () => {
    expect(libraryProblems(imported)).toEqual([]);

    const used = new Set(imported.flatMap(([file, spec]) => (file.includes('/src/') ? [libraryOf(spec)] : [])));
    expect([...LIBRARIES.keys()].filter((library) => !used.has(library))).toEqual([]);
  });
});

// ------------------------------------------------------- the solver's folder

/*
 * One folder imports the physics engine, and takes and gives plain values: the
 * day another engine does better, that folder is rewritten and nothing else is
 * read again. Which holds only while the rest knows nothing of the engine, and
 * a comment is where that knowledge comes back first: twenty of them, in four
 * packages, explained our own code by what Rapier does. So a source outside
 * says "the solver", and what is true of one engine is written in its folder.
 */

/**
 * The sources outside the folder that reach past its `index.ts`, or name the
 * engine, a line each. The folder's path in an import is no mention: that is
 * how its index is reached.
 */
function solverProblems(sources: readonly (readonly [path: string, source: string])[]): string[] {
  return sources.flatMap(([path, source]) => {
    if (!path.includes('/src/') || path.startsWith(SOLVER)) return [];
    const inside = specifiersIn(source).filter((spec) => /(^|\/)rapier(\/|$)/.test(spec));
    const past = inside.filter((spec) => !/(^|\/)rapier$/.test(spec)).map((spec) => `${path} -> ${spec}: only ${SOLVER}index.ts is imported`);
    const said = inside.reduce((text, spec) => text.replaceAll(`'${spec}'`, "''"), source);
    const named = said.split('\n').flatMap((line, i) => (/rapier/i.test(line) ? [`${path}:${i + 1}: names the engine`] : []));
    return [...past, ...named];
  });
}

describe("the solver's folder", () => {
  const found = (path: string, source: string) => solverProblems([[path, source]]);

  it('reports a source that reaches past its index', () => {
    expect(found('modules/physics/src/runtime/body.ts', "import { SolverBody } from './rapier/body';")).toEqual([
      `modules/physics/src/runtime/body.ts -> ./rapier/body: only ${SOLVER}index.ts is imported`,
    ]);
    expect(found('modules/physics/src/editor/outline.ts', "import type { Solver } from '../runtime/rapier/solver';")).toEqual([
      `modules/physics/src/editor/outline.ts -> ../runtime/rapier/solver: only ${SOLVER}index.ts is imported`,
    ]);
  });

  it('reports a source that names the engine: in a comment, in a name, in what it says', () => {
    expect(found('packages/runtime/src/world/World.ts', 'const a = 1;\n// Once: Rapier answers a world freed twice by throwing.')).toEqual([
      'packages/runtime/src/world/World.ts:2: names the engine',
    ]);
    expect(found('modules/physics/src/runtime/body.ts', 'const { rapierOf } = body;\nwarn("RAPIER");')).toEqual([
      'modules/physics/src/runtime/body.ts:1: names the engine',
      'modules/physics/src/runtime/body.ts:2: names the engine',
    ]);
  });

  it('lets its own files be, a test, and whoever imports its index', () => {
    expect(found(`${SOLVER}body.ts`, "import RAPIER from '@dimforge/rapier3d-compat';")).toEqual([]);
    expect(found('modules/physics/test/layers.test.ts', "// Rapier's\nimport { layerBits } from '../src/runtime/rapier/layers';")).toEqual([]);
    expect(found('modules/physics/src/runtime/body.ts', "import { SolverBody } from './rapier';")).toEqual([]);
  });

  it('finds none in the tree', () => {
    expect(solverProblems(files.map((file) => [show(file), readFileSync(file, 'utf8')]))).toEqual([]);
  });
});

// ----------------------------------------------------------------- the cycles

/**
 * Every knot in the graph: Tarjan's strongly connected components, plus the file
 * that imports itself. Iterative rather than recursive, so that how deep the
 * import graph gets is never a question about the call stack.
 *
 * A component rather than a path, because a component is stable. The path a
 * traversal happens to take through a knot changes with the order the files are
 * read; the set of files in the knot does not. That is what makes the list below
 * something to compare against rather than something to keep re-recording.
 */
function cycles(): string[][] {
  let counter = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const found: string[][] = [];
  // A file is given its low-link when it is first reached, and every file read
  // below has been reached.
  const lowOf = (file: string): number => assertDefined(low.get(file), 'the low-link of a reached file');

  for (const start of files) {
    if (index.has(start)) continue;
    // Each frame remembers how far through its own edge list it has walked.
    const work: { node: string; next: number }[] = [{ node: start, next: 0 }];
    index.set(start, counter);
    low.set(start, counter);
    counter += 1;
    stack.push(start);
    onStack.add(start);

    while (work.length > 0) {
      const frame = assertDefined(work[work.length - 1], 'the frame on top of the work stack');
      const edges = graph.get(frame.node) ?? [];
      if (frame.next < edges.length) {
        const next = assertDefined(edges[frame.next], 'the next edge of the frame');
        frame.next += 1;
        if (!index.has(next)) {
          index.set(next, counter);
          low.set(next, counter);
          counter += 1;
          stack.push(next);
          onStack.add(next);
          work.push({ node: next, next: 0 });
        } else if (onStack.has(next)) {
          const reachedAt = assertDefined(index.get(next), 'the index of a file on the stack');
          low.set(frame.node, Math.min(lowOf(frame.node), reachedAt));
        }
        continue;
      }

      work.pop();
      const parent = work[work.length - 1];
      if (parent) low.set(parent.node, Math.min(lowOf(parent.node), lowOf(frame.node)));
      if (low.get(frame.node) === index.get(frame.node)) {
        const component: string[] = [];
        for (;;) {
          const popped = assertDefined(stack.pop(), 'the file on top of the component stack');
          onStack.delete(popped);
          component.push(popped);
          if (popped === frame.node) break;
        }
        // A file importing itself is a component of one, and it is still a
        // cycle — a barrel that re-exports itself is the usual way it happens.
        const selfImport = (graph.get(frame.node) ?? []).includes(frame.node);
        if (component.length > 1 || selfImport) found.push(component.map(show).sort());
      }
    }
  }

  // A component holds at least the file that closed it, so `''` orders nothing.
  return found.sort((a, b) => (a[0] ?? '').localeCompare(b[0] ?? ''));
}

/*
 * None, and none is let in quietly: two files in a cycle can only be read, moved
 * or loaded together. There were four when this was written, and each was one
 * file reaching back for what it is handed now.
 */
describe('import cycles', () => {
  it('has none', () => {
    expect(cycles()).toEqual([]);
  });
});

// ----------------------------------------------------------------- the modules

/*
 * A module is `modules/<id>/`: a `package.json` and one folder of `src/` per
 * layer it has a part in. The rules below are what lets one be added or removed
 * by adding or removing that folder, and a line in each root that activates it:
 *
 *  - a part reaches the kernel through its packages' entry points, at or below
 *    its own layer, never a file inside one — an entry point is what the kernel
 *    undertakes to keep, and a deep path is whatever happened to be there;
 *  - a part reaches its own lower parts, and the parts of another module at its
 *    layer or below, by their package paths; a relative import stays inside the
 *    part;
 *  - nothing outside the modules imports one, but the roots, and no root a
 *    `player` part, which is a script and no part of an app;
 *  - no file outside a module names it, or a component type or an asset kind it
 *    defines, but the roots and what measures the app: a kernel that named one
 *    would need an edit the day the module goes; and another module does only if
 *    it declares it;
 *  - and a part that runs in a game comes with what weighs it, `test/bench.ts`,
 *    since what each module costs is measured alone.
 *
 * Read from each module's own `package.json`, which `packages.test.ts` holds to
 * what the module imports: the other modules it needs are the ones it names.
 */

interface Module extends Manifest {
  /** Its folder's name, and its package's. */
  readonly id: string;
  /** The parts it has, as folders of its `src/`. */
  readonly parts: readonly string[];
  /** What its core and backend parts register that some root may want, asked of them. */
  readonly brings: readonly Brought[];
}

/** What a module may bring a root that is no editor window: see `WANTED`. */
type Brought = 'a component type' | 'an asset kind' | 'a project setting' | "an asset kind's backend part";

const SCOPE = '@three-studio/';
const KERNEL_PACKAGES: readonly string[] = WORKSPACE_PACKAGE_NAMES;

/** What the import rules of the modules find wrong in these files, a line each. */
function moduleImportProblems(
  modules: readonly Module[],
  roots: ReadonlySet<string>,
  sources: readonly (readonly [path: string, source: string])[],
): string[] {
  const problems: string[] = [];
  const ids = new Set(modules.map((module) => module.id));

  for (const [path, source] of sources) {
    const [, ownerId, part] = /^modules\/([^/]+)\/src\/([^/]+)\//.exec(path) ?? [];
    const owner = modules.find((module) => module.id === ownerId);
    const inModule = path.startsWith('modules/');

    for (const spec of specifiersIn(source)) {
      const [, scoped, rest] = /^@three-studio\/([^/]+)(?:\/(.*))?$/.exec(spec) ?? [];
      const namesModule = scoped !== undefined && ids.has(scoped);

      // Outside the modules, only a root imports one.
      if (!inModule) {
        if (namesModule && !roots.has(path)) problems.push(`${path}: imports the module ${scoped}, and is no composition root`);
        else if (namesModule && rest === 'player') problems.push(`${path}: imports ${spec}, a script its module builds by itself`);
        continue;
      }
      // A module's tests are tests: they may reach what they check.
      if (owner === undefined || part === undefined) continue;

      if (spec.startsWith('.')) {
        const target = join(dirname(path), spec);
        if (!target.startsWith(`modules/${owner.id}/src/${part}/`)) problems.push(`${path}: ${spec} leaves its part`);
      } else if (scoped !== undefined && KERNEL_PACKAGES.includes(scoped)) {
        if (rest !== undefined) problems.push(`${path}: ${spec} reaches past the entry point of ${SCOPE}${scoped}`);
        else if (!mayImport(part, scoped)) problems.push(`${path}: ${spec} is above its layer`);
      } else if (namesModule) {
        const lower = rest !== undefined && MODULE_PARTS.some((known) => known === rest) && mayImport(part, rest);
        if (scoped === owner.id) {
          if (rest === part || !lower) problems.push(`${path}: ${spec} is not one of its own lower parts`);
        } else if (!lower) {
          problems.push(`${path}: ${spec} is above its layer`);
        }
      }
    }
  }
  return problems;
}

/**
 * What measures the app names what it measures, by its id, to the registries it
 * is handed: the performance harness generates scenes of what the app ships, and
 * each module is weighed on one base scene, a box, a sun and a camera. Neither
 * is an exception to the imports: both activate the modules they find on disk.
 */
const MEASURES: readonly string[] = ['tools/perf/', 'test/bench/'];

/**
 * The files that name what belongs to a module, a line each: its id, or that of
 * a component type or an asset kind it defines, held as a value.
 *
 * A module names its own, and what the modules it declares define. Another's
 * type compiles here, where every module is in one program, and no longer in
 * the package it is built into; its tests may name any. The words of its own
 * schemas are its own, another's type bearing one or not.
 */
function moduleNameProblems(
  { owners, words }: Names,
  modules: readonly Module[],
  roots: ReadonlySet<string>,
  sources: readonly (readonly [path: string, source: string])[],
): string[] {
  const problems: string[] = [];
  for (const [path, source] of sources) {
    const [, id, folder] = /^modules\/([^/]+)\/([^/]+)/.exec(path) ?? [];
    if ((id !== undefined && folder !== 'src') || MEASURES.some((measures) => path.startsWith(measures)) || roots.has(path)) continue;
    const module = modules.find((it) => it.id === id);
    for (const name of [...valuesIn(path, source)].sort()) {
      const owner = owners.get(name);
      if (owner === undefined || owner === id || module?.needs.has(`${SCOPE}${owner}`)) continue;
      if (id !== undefined && words.get(id)?.has(name)) continue;
      problems.push(`${path}: names ${name}, which belongs to ${module === undefined ? 'a module' : `${owner}, which it does not declare`}`);
    }
  }
  return problems;
}

/** The modules with a runtime part and nothing to weigh it by, a line each. */
function benchProblems(modules: readonly Module[], paths: ReadonlySet<string>): string[] {
  return modules
    .filter(({ id, parts }) => parts.includes('runtime') && !paths.has(`modules/${id}/test/bench.ts`))
    .map(({ id }) => `modules/${id}: has a runtime part, and no test/bench.ts that weighs it`);
}

/*
 * What counts is what holds a name as a value — a string, an object's key — and
 * not an identifier: a variable called `model` names no type, nor does the
 * shorthand that passes it on, and a comment may say "light". Nor do the options
 * a class is made with, whose names are the class's: a material of three's takes
 * a `fog`.
 */

/** What a source holds as a value — its strings, its templates' text, its objects' keys written out — and no identifier, no comment. */
function valuesIn(path: string, source: string): ReadonlySet<string> {
  const values = new Set<string>();
  /** Reached after the `new` they are handed to. */
  const options = new Set<object>();
  const ast = parse(source, { sourceType: 'module', plugins: path.endsWith('.tsx') ? ['typescript', 'jsx'] : ['typescript'] });
  traverseFast(ast, (node) => {
    if (node.type === 'StringLiteral') values.add(node.value);
    else if (node.type === 'TemplateElement') values.add(node.value.raw);
    else if (node.type === 'NewExpression') {
      for (const given of node.arguments) if (given.type === 'ObjectExpression') for (const option of given.properties) options.add(option);
    } else if (node.type === 'ObjectProperty' || node.type === 'ObjectMethod') {
      const written = !node.computed && !(node.type === 'ObjectProperty' && node.shorthand) && !options.has(node);
      if (written && node.key.type === 'Identifier') values.add(node.key.name);
    }
  });
  return values;
}

// ----------------------------- the project and the runtime, which know no kind

/*
 * What the backend knows of an asset kind beyond its definition — what its
 * files' bytes say, the copy one is loaded through, the one file it ships as —
 * is the kind's part, registered beside the channels. The scan, the copies and
 * the build held it in switches on the kind, and a module's kind had no way
 * into any of them. A document the build reads of a kind, it reads by the
 * kind's handle, which an import shows.
 *
 * Likewise in the runtime: how a kind's files become what is drawn, what that
 * weighs and how it is freed are its loader's to say, and what draws a document
 * or holds its files names none. The kernel's own kinds are held to it, as the
 * rule above holds what is a module's.
 */

/** The files of the two packages that may name a kernel's kind: its parts. */
const KIND_PARTS: readonly string[] = ['packages/project/src/kinds/**', 'packages/runtime/src/assets/{holdTexture,imageLoader}.ts'];

/** The files of the project and of the runtime that name an asset kind and are no kind's part, a line each. */
function kindNameProblems(
  kinds: ReadonlySet<string>,
  sources: readonly (readonly [path: string, source: string])[],
): string[] {
  const problems: string[] = [];
  for (const [path, source] of sources) {
    if (!/^packages\/(project|runtime)\/src\//.test(path) || KIND_PARTS.some((part) => matchesGlob(path, part))) continue;
    const named = [...valuesIn(path, source)].filter((value) => kinds.has(value));
    for (const name of named.sort()) problems.push(`${path}: names the asset kind ${name}, which is its own parts' to name`);
  }
  return problems;
}

/** The modules on disk, each with what its `package.json` says and what its parts register. */
async function modulesOnDisk(): Promise<Module[]> {
  const manifests = new Map(manifestsIn(repoRoot, 'modules').map((manifest) => [manifest.folder, manifest]));
  return Promise.all(
    MODULES.map(async ({ id, parts }) => ({
      ...assertDefined(manifests.get(`modules/${id}`), `the manifest of ${id}`),
      id,
      parts,
      brings: await broughtBy(id, parts),
    })),
  );
}

/** Registers what one of a module's parts gives, asked of the module itself. */
async function activatePart(id: string, part: 'core' | 'backend', registries: CoreRegistries): Promise<void> {
  const loaded: unknown = await import(join(repoRoot, 'modules', id, `src/${part}/index.ts`));
  const activate = isRecord(loaded) ? loaded['activate'] : undefined;
  if (typeof activate === 'function') activate(registries);
}

async function broughtBy(id: string, parts: readonly string[]): Promise<Brought[]> {
  const registries = createBackendRegistries();
  if (parts.includes('core')) await activatePart(id, 'core', registries);
  if (parts.includes('backend')) await activatePart(id, 'backend', registries);
  const { components, assetKinds, settings, assetKindBackends } = registries;
  return [
    ...(components.values().length > 0 ? (['a component type'] as const) : []),
    ...(assetKinds.values().length > 0 ? (['an asset kind'] as const) : []),
    ...(settings.values().some(({ scope }) => scope === 'project') ? (['a project setting'] as const) : []),
    ...(assetKindBackends.values().length > 0 ? (["an asset kind's backend part"] as const) : []),
  ];
}

/** What the modules are written in, asked of them, so that no list here has to know it. */
interface Names {
  /** Every name that belongs to a module, with the module: its id, and those of the component types and the asset kinds it registers. */
  readonly owners: ReadonlyMap<string, string>;
  /** By module, the names its schemas give their fields and their variants. */
  readonly words: ReadonlyMap<string, ReadonlySet<string>>;
}

async function namesOf(modules: readonly Module[]): Promise<Names> {
  const owners = new Map(modules.map(({ id }) => [id, id]));
  const words = new Map<string, ReadonlySet<string>>();
  for (const { id } of modules.filter(({ parts }) => parts.includes('core'))) {
    const registries = createCoreRegistries();
    await activatePart(id, 'core', registries);
    const [types, kinds] = [registries.components.values(), registries.assetKinds.values()];
    for (const defined of [...types, ...kinds]) owners.set(defined.id, id);
    words.set(id, new Set([...types.map(({ schema }) => schema), ...kinds.map(({ settings }) => settings)].flatMap(wordsIn)));
  }
  return { owners, words };
}

/** The names a schema gives, however deep. */
function wordsIn(schema: Schema): readonly string[] {
  return Object.entries(schema).flatMap(([name, field]) => [name, ...wordsOf(field)]);
}

function wordsOf(field: SchemaField): readonly string[] {
  if (field.type === 'list') return wordsOf(field.item);
  if (field.type === 'object') return wordsIn(field.fields);
  if (field.type === 'union') return Object.entries(field.variants).flatMap(([kind, { fields }]) => [kind, ...wordsIn(fields)]);
  return [];
}

// ------------------------------------------------------- the composition roots

/*
 * Where an app's registries are made and filled, and the only places: the
 * editor's window, which is the launcher's too; the player, which the device
 * page runs as well; the desktop main process; and the command line. Each with
 * the layers it builds, whose activations it has to call. Named once, here.
 *
 * A library function that made registries of its own would hold an app context
 * no root activated and no test can hand in — the module state the registries
 * replaced, under another name. And a root that took a hot update would
 * register a second time into registries that refuse it: an edit to anything a
 * root activates reloads the window instead, which is what Vite does when no
 * module on the way accepts the update.
 */
const ROOTS: ReadonlyMap<string, readonly ('Core' | 'Runtime' | 'Editor' | 'Backend')[]> = new Map([
  ['apps/desktop/src/renderer/src/main.tsx', ['Core', 'Runtime', 'Editor']],
  ['apps/player/src/main.ts', ['Core', 'Runtime']],
  ['apps/desktop/src/main/index.ts', ['Core', 'Backend']],
  ['apps/cli/src/main.ts', ['Core', 'Backend']],
]);

/**
 * Where a root that activates only some of the modules holds them: the player,
 * which loads the ones its game uses. It names none itself, and activates what
 * its table loads.
 */
const TABLES: ReadonlyMap<string, string> = new Map([['apps/player/src/main.ts', 'apps/player/src/modules.ts']]);

/** The files that import a module: each root, or its table. */
const IMPORTERS: ReadonlySet<string> = new Set([...ROOTS.keys()].map((root) => TABLES.get(root) ?? root));

/** Where else registries may be made: the four files that declare them, the tools, and the tests. */
function mayMakeRegistries(path: string): boolean {
  return (
    ROOTS.has(path) ||
    path === 'packages/core/src/registries.ts' ||
    path === 'packages/runtime/src/registries.ts' ||
    path === 'packages/editor/src/registries.ts' ||
    path === 'packages/project/src/backend/registries.ts' ||
    path.startsWith('tools/') ||
    /(^|\/)test\//.test(path)
  );
}

/**
 * What a module has to bring for the two roots that are no editor's to activate
 * it. The editor's own, its window and its main process, take every module; a
 * game and a build take what they would not run or read right without, and pass
 * over the rest: settings of the application's nobody reads there, a server
 * nobody starts, in each game and in the command line's one file.
 */
const WANTED: ReadonlyMap<string, readonly Brought[]> = new Map([
  ['apps/player/src/main.ts', ['a component type', 'an asset kind']],
  ['apps/cli/src/main.ts', ['a component type', 'an asset kind', 'a project setting', "an asset kind's backend part"]],
]);

/** Whether a root has to activate a module. One that runs in a game is always the player's. */
function takes(root: string, { parts, brings }: Module): boolean {
  const wanted = WANTED.get(root);
  if (wanted === undefined || brings.some((brought) => wanted.includes(brought))) return true;
  return TABLES.has(root) && parts.includes('runtime');
}

const MAKES_REGISTRIES = /\bcreate(?:Core|Runtime|Editor|Backend)Registries\(/;

/**
 * What the rules of the roots find wrong in these files, a line each.
 *
 * A root activates every module too, part by part: each part of a layer the
 * root builds, imported whole (`import * as sparksCore from …`) and activated
 * after the kernel's own activation of that layer, since a module registers
 * into what the kernel has filled. A module no root activates would be a folder
 * that does nothing, with no error anywhere. But one that brings a root nothing
 * (`WANTED`) is not to be there.
 *
 * And every root activates them in one order, layer by layer, dependencies
 * first. What must not hang on it says so itself — where a type sits in the
 * Inspector, when a subsystem steps —, but two orders would be two apps to
 * think of each time something registers twice or too early. A table is in that
 * order too, which is the order its root activates what it loads in.
 */
function rootProblems(
  sources: readonly (readonly [path: string, source: string])[],
  modules: readonly Module[] = [],
): string[] {
  const problems: string[] = [];
  for (const [path, source] of sources) {
    if (!mayMakeRegistries(path) && MAKES_REGISTRIES.test(source)) {
      problems.push(`${path}: makes registries, and is no composition root`);
    }
    if ([...TABLES.values()].includes(path)) {
      const root = [...TABLES].find(([, table]) => table === path)?.[0] ?? path;
      problems.push(...tableProblems(path, source, modules.filter((module) => takes(root, module))));
    }
    const layers = ROOTS.get(path);
    if (layers === undefined) continue;
    for (const layer of layers) {
      if (!source.includes(`activate${layer}(`)) problems.push(`${path}: never calls activate${layer}`);
      if (TABLES.has(path)) continue;
      const part = layer.toLowerCase();
      let last = { spec: '', at: -1 };
      for (const module of inOrder(modules).filter((candidate) => candidate.parts.includes(part))) {
        const spec = `${SCOPE}${module.id}/${part}`;
        if (!takes(path, module)) {
          if (source.includes(`'${spec}'`)) problems.push(`${path}: activates ${spec}, which brings it nothing`);
          continue;
        }
        const name = new RegExp(`import \\* as (\\w+) from '${spec}'`).exec(source)?.[1];
        const activated = name === undefined ? -1 : source.indexOf(`${name}.activate(`);
        if (activated === -1) problems.push(`${path}: never activates ${spec}`);
        else if (activated < source.indexOf(`activate${layer}(`)) {
          problems.push(`${path}: activates ${spec} before the kernel's own ${part}`);
        } else if (activated < last.at) problems.push(`${path}: activates ${spec} before ${last.spec}, which comes first`);
        else last = { spec, at: activated };
      }
    }
    if (source.includes('import.meta.hot')) problems.push(`${path}: reads import.meta.hot`);
  }
  return problems;
}

/**
 * What is wrong with a table of modules, a line each, given those its root
 * takes. It has a line for each and no other, which imports its core and runtime
 * parts once, by an `import()`: a part imported otherwise is in every game.
 */
function tableProblems(path: string, source: string, modules: readonly Module[]): string[] {
  const problems: string[] = [];
  const lines = new Map(source.split(/\bid: '/).slice(1).map((line) => [line.slice(0, line.indexOf("'")), line]));
  let last = { id: '', at: -1 };
  for (const { id, parts } of inOrder(modules)) {
    const specs = ['core', 'runtime'].filter((part) => parts.includes(part)).map((part) => `${SCOPE}${id}/${part}`);
    const line = lines.get(id);
    if (line === undefined) {
      problems.push(`${path}: has no line for ${id}`);
      continue;
    }
    for (const spec of specs) {
      if (line.split(`import('${spec}')`).length !== 2) problems.push(`${path}: the line of ${id} does not import ${spec} once`);
    }
    const others = specifiersIn(line).filter((spec) => !specs.includes(spec));
    for (const spec of others) problems.push(`${path}: the line of ${id} imports ${spec}`);
    const at = [...lines.keys()].indexOf(id);
    if (at < last.at) problems.push(`${path}: has ${id} before ${last.id}, which comes first`);
    else last = { id, at };
  }
  for (const id of lines.keys()) {
    if (!modules.some((module) => module.id === id)) problems.push(`${path}: has a line for ${id}, which brings a game nothing`);
  }
  return problems;
}

/** A module made up, which defines a component type: its parts, and the modules it needs. */
const moduleOf = (id: string, parts: readonly string[], ...needs: readonly string[]): Module => ({
  ...manifestOf(`modules/${id}`, {
    name: `${SCOPE}${id}`,
    version: '1.2.0',
    dependencies: Object.fromEntries(needs.map((need) => [`${SCOPE}${need}`, '1.2.0'])),
  }),
  id,
  parts,
  brings: ['a component type'],
});

describe('the composition roots', () => {
  it('reports a library file that makes registries', () => {
    expect(rootProblems([['packages/editor/src/panel.ts', 'const own = createRuntimeRegistries();']])).toEqual([
      'packages/editor/src/panel.ts: makes registries, and is no composition root',
    ]);
    expect(rootProblems([['apps/desktop/src/main/ipc.ts', 'const own = createBackendRegistries();']])).toEqual([
      'apps/desktop/src/main/ipc.ts: makes registries, and is no composition root',
    ]);
  });

  it('reports a root that leaves a layer it builds unactivated', () => {
    const root = 'const registries = createRuntimeRegistries();\nactivateCore(registries);\n';
    expect(rootProblems([['apps/player/src/main.ts', root]])).toEqual([
      'apps/player/src/main.ts: never calls activateRuntime',
    ]);
  });

  it('reports an editor window that leaves the editor\'s own parts unactivated', () => {
    const root = 'const registries = createEditorRegistries();\nactivateCore(registries);\nactivateRuntime(registries);\n';
    expect(rootProblems([['apps/desktop/src/renderer/src/main.tsx', root]])).toEqual([
      'apps/desktop/src/renderer/src/main.tsx: never calls activateEditor',
    ]);
  });

  it('reports a root that reads import.meta.hot', () => {
    const root = 'activateCore(registries);\nactivateBackend(registries);\nimport.meta.hot?.accept();\n';
    expect(rootProblems([['apps/desktop/src/main/index.ts', root]])).toEqual([
      'apps/desktop/src/main/index.ts: reads import.meta.hot',
    ]);
  });

  it('finds none in the tree: only the roots, the tools and the tests make registries', async () => {
    // A root that moved would match nothing and pass every rule: it is looked
    // for first.
    const scanned = files.map(show);
    for (const root of [...ROOTS.keys(), ...TABLES.values()]) expect(scanned).toContain(root);

    expect(rootProblems(files.map((file) => [show(file), readFileSync(file, 'utf8')]), await modulesOnDisk())).toEqual([]);
  });

  it('reports a root that leaves a module\'s part unactivated, or activates it before the kernel\'s', () => {
    const sparks = moduleOf('sparks', ['core', 'backend']);
    const root = (body: string): string[] => rootProblems([['apps/cli/src/main.ts', body]], [sparks]);
    const imports =
      "import * as sparksCore from '@three-studio/sparks/core';\nimport * as sparksBackend from '@three-studio/sparks/backend';\n";

    expect(root(`${imports}activateCore(r);\nsparksCore.activate(r);\nactivateBackend(r);\nsparksBackend.activate(r);\n`)).toEqual([]);
    expect(root(`${imports}activateCore(r);\nsparksCore.activate(r);\nactivateBackend(r);\n`)).toEqual([
      'apps/cli/src/main.ts: never activates @three-studio/sparks/backend',
    ]);
    expect(root(`${imports}sparksCore.activate(r);\nactivateCore(r);\nactivateBackend(r);\nsparksBackend.activate(r);\n`)).toEqual([
      "apps/cli/src/main.ts: activates @three-studio/sparks/core before the kernel's own core",
    ]);
  });

  it("reports a player's table that leaves a part out, imports one twice or on another's line, or has an order of its own", () => {
    const all = [moduleOf('trails', ['core', 'runtime']), moduleOf('sparks', ['core', 'runtime', 'editor'], 'trails'), { ...moduleOf('ambience', ['editor']), brings: [] }];
    const line = (id: string, ...specs: string[]): string => `  { id: '${id}', ${specs.map((spec) => `x: () => import('@three-studio/${spec}')`).join(', ')} },\n`;
    const table = (...lines: string[]): string[] => rootProblems([['apps/player/src/modules.ts', lines.join('')]], all);
    const trails = line('trails', 'trails/core', 'trails/runtime');
    const sparks = line('sparks', 'sparks/core', 'sparks/runtime');

    // A module that brings a game nothing has no line.
    expect(table(trails, sparks)).toEqual([]);
    expect(table(trails)).toEqual(['apps/player/src/modules.ts: has no line for sparks']);
    expect(table(trails, line('sparks', 'sparks/core'))).toEqual([
      'apps/player/src/modules.ts: the line of sparks does not import @three-studio/sparks/runtime once',
    ]);
    expect(table(trails, line('sparks', 'sparks/core', 'sparks/runtime', 'sparks/core'))).toEqual([
      'apps/player/src/modules.ts: the line of sparks does not import @three-studio/sparks/core once',
    ]);
    expect(table(trails, line('sparks', 'sparks/core', 'sparks/runtime', 'trails/core'))).toEqual([
      'apps/player/src/modules.ts: the line of sparks imports @three-studio/trails/core',
    ]);
    expect(table(sparks, trails)).toEqual(['apps/player/src/modules.ts: has sparks before trails, which comes first']);
  });

  it('reports a root that activates the modules in an order of its own: dependencies come first, then by id', () => {
    const all = [moduleOf('trails', ['core']), moduleOf('sparks', ['core'], 'trails'), moduleOf('flares', ['core'])];
    const root = (...ids: string[]): string[] => {
      const imports = ids.map((id) => `import * as ${id}Core from '@three-studio/${id}/core';\n`).join('');
      const activations = ids.map((id) => `${id}Core.activate(r);\n`).join('');
      return rootProblems([['apps/cli/src/main.ts', `${imports}activateCore(r);\n${activations}activateBackend(r);\n`]], all);
    };

    expect(root('flares', 'trails', 'sparks')).toEqual([]);
    expect(root('flares', 'sparks', 'trails')).toEqual([
      'apps/cli/src/main.ts: activates @three-studio/sparks/core before @three-studio/trails/core, which comes first',
    ]);
    expect(root('trails', 'flares', 'sparks')).toEqual([
      'apps/cli/src/main.ts: activates @three-studio/trails/core before @three-studio/flares/core, which comes first',
    ]);
  });

  it('passes over a module that brings the player or the command line nothing, and reports one of its lines there', () => {
    const lanterns: Module = { ...moduleOf('lanterns', ['core', 'editor', 'backend', 'player']), brings: [] };
    const kernel = 'activateCore(r);\nactivateBackend(r);\n';
    const imported = "import * as lanternsCore from '@three-studio/lanterns/core';\n";
    const cli = (source: string, module: Module): string[] => rootProblems([['apps/cli/src/main.ts', source]], [module]);
    const table = (source: string, module: Module): string[] => rootProblems([['apps/player/src/modules.ts', source]], [module]);

    expect(cli(kernel, lanterns)).toEqual([]);
    expect(table('', lanterns)).toEqual([]);
    expect(cli(`${imported}activateCore(r);\nlanternsCore.activate(r);\nactivateBackend(r);\n`, lanterns)).toEqual([
      'apps/cli/src/main.ts: activates @three-studio/lanterns/core, which brings it nothing',
    ]);
    expect(table("  { id: 'lanterns', core: () => import('@three-studio/lanterns/core') },\n", lanterns)).toEqual([
      'apps/player/src/modules.ts: has a line for lanterns, which brings a game nothing',
    ]);
    // The editor's window takes it all the same.
    expect(rootProblems([['apps/desktop/src/main/index.ts', kernel]], [lanterns])).toEqual([
      'apps/desktop/src/main/index.ts: never activates @three-studio/lanterns/core',
      'apps/desktop/src/main/index.ts: never activates @three-studio/lanterns/backend',
    ]);
  });

  it('reports a module that brings a type and is missing from the player or the command line, and a project setting from the second alone', () => {
    const lanterns = moduleOf('lanterns', ['core', 'editor']);
    const cli = (module: Module): string[] =>
      rootProblems([['apps/cli/src/main.ts', 'activateCore(r);\nactivateBackend(r);\n']], [module]);
    const table = (module: Module): string[] => rootProblems([['apps/player/src/modules.ts', '']], [module]);

    expect(cli(lanterns)).toEqual(['apps/cli/src/main.ts: never activates @three-studio/lanterns/core']);
    expect(table(lanterns)).toEqual(['apps/player/src/modules.ts: has no line for lanterns']);
    // A project that sets it would be refused by a command line that does not know it; a game is handed the values it reads.
    const setting: Module = { ...lanterns, brings: ['a project setting'] };
    expect(cli(setting)).toEqual(['apps/cli/src/main.ts: never activates @three-studio/lanterns/core']);
    expect(table(setting)).toEqual([]);
    // What runs in a game is the game's, a type or not.
    expect(table({ ...lanterns, parts: ['runtime'], brings: [] })).toEqual(['apps/player/src/modules.ts: has no line for lanterns']);
  });

  it("reports the main's root when it leaves a module's backend part unactivated", () => {
    const sparks = moduleOf('sparks', ['core', 'host-api', 'editor', 'backend']);
    const root = (body: string): string[] => rootProblems([['apps/desktop/src/main/index.ts', body]], [sparks]);
    const core = "import * as sparksCore from '@three-studio/sparks/core';\nactivateCore(r);\nsparksCore.activate(r);\nactivateBackend(r);\n";

    // Its `host-api` part holds definitions and has nothing to activate.
    expect(root(`import * as sparksBackend from '@three-studio/sparks/backend';\n${core}sparksBackend.activate(r);\n`)).toEqual([]);
    expect(root(core)).toEqual(['apps/desktop/src/main/index.ts: never activates @three-studio/sparks/backend']);
  });
});

describe('the modules', () => {
  // Two made-up modules, so that each rule is shown to bite whatever the tree holds.
  const sparks = moduleOf('sparks', ['core', 'runtime', 'editor'], 'trails');
  const trails = moduleOf('trails', ['core', 'runtime']);
  const roots: ReadonlySet<string> = new Set(['apps/player/src/modules.ts']);
  const found = (path: string, source: string): string[] => moduleImportProblems([sparks, trails], roots, [[path, source]]);

  it('lets a part import the kernel by its entry points, its own lower parts, those of another module, and a package', () => {
    const part = [
      "import { defineSystem } from '@three-studio/runtime';",
      "import type { EntityId } from '@three-studio/core';",
      "import { sparkType } from '@three-studio/sparks/core';",
      "import { trailType } from '@three-studio/trails/core';",
      "import { Mesh } from 'three/webgpu';",
      "import { sprite } from './sprite';",
    ].join('\n');

    expect(found('modules/sparks/src/runtime/index.ts', part)).toEqual([]);
  });

  it('reports a part that reaches past a kernel entry point', () => {
    expect(found('modules/sparks/src/core/index.ts', "import { planFields } from '@three-studio/core/fieldSchema';")).toEqual([
      'modules/sparks/src/core/index.ts: @three-studio/core/fieldSchema reaches past the entry point of @three-studio/core',
    ]);
  });

  it('reports a part that reaches above its layer: the kernel\'s, its own, another module\'s', () => {
    expect(found('modules/sparks/src/core/index.ts', "import { World } from '@three-studio/runtime';")).toEqual([
      'modules/sparks/src/core/index.ts: @three-studio/runtime is above its layer',
    ]);
    expect(found('modules/sparks/src/runtime/index.ts', "import { pane } from '@three-studio/sparks/editor';")).toEqual([
      'modules/sparks/src/runtime/index.ts: @three-studio/sparks/editor is not one of its own lower parts',
    ]);
    expect(found('modules/sparks/src/core/index.ts', "import { trail } from '@three-studio/trails/runtime';")).toEqual([
      'modules/sparks/src/core/index.ts: @three-studio/trails/runtime is above its layer',
    ]);
  });

  it("lets the editor and backend parts reach the module's host-api part, and neither reach the other", () => {
    const flares = moduleOf('flares', ['core', 'host-api', 'runtime', 'editor', 'backend']);
    const problems = (path: string, source: string): string[] => moduleImportProblems([flares], roots, [[path, source]]);
    const channels = "import { FLARE_CHANNELS } from '@three-studio/flares/host-api';";

    expect(problems('modules/flares/src/editor/index.ts', channels)).toEqual([]);
    expect(problems('modules/flares/src/backend/index.ts', `${channels}\nimport { serveChannel } from '@three-studio/project';`)).toEqual([]);
    expect(problems('modules/flares/src/runtime/index.ts', channels)).toEqual([
      'modules/flares/src/runtime/index.ts: @three-studio/flares/host-api is not one of its own lower parts',
    ]);
    expect(problems('modules/flares/src/editor/index.ts', "import { activate } from '@three-studio/flares/backend';")).toEqual([
      'modules/flares/src/editor/index.ts: @three-studio/flares/backend is not one of its own lower parts',
    ]);
    expect(problems('modules/flares/src/backend/index.ts', "import { panel } from '@three-studio/flares/editor';")).toEqual([
      'modules/flares/src/backend/index.ts: @three-studio/flares/editor is not one of its own lower parts',
    ]);
  });

  it('holds a player part to core and the runtime, and reports whatever imports one', () => {
    const lanterns = moduleOf('lanterns', ['core', 'host-api', 'editor', 'backend', 'player']);
    const problems = (path: string, source: string): string[] => moduleImportProblems([lanterns], roots, [[path, source]]);

    expect(
      problems(
        'modules/lanterns/src/player/index.ts',
        "import { PLAYER } from '@three-studio/lanterns/core';\nimport type { PlayerAnnouncement } from '@three-studio/runtime';",
      ),
    ).toEqual([]);
    expect(problems('modules/lanterns/src/player/index.ts', "import { Root } from '@three-studio/editor';")).toEqual([
      'modules/lanterns/src/player/index.ts: @three-studio/editor is above its layer',
    ]);
    const imports = "import '@three-studio/lanterns/player';";
    expect(problems('modules/lanterns/src/backend/index.ts', imports)).toEqual([
      'modules/lanterns/src/backend/index.ts: @three-studio/lanterns/player is not one of its own lower parts',
    ]);
    expect(problems('apps/player/src/modules.ts', imports)).toEqual([
      'apps/player/src/modules.ts: imports @three-studio/lanterns/player, a script its module builds by itself',
    ]);
  });

  it('reports a relative import that leaves its part', () => {
    expect(found('modules/sparks/src/runtime/system.ts', "import { sparkType } from '../core/index';")).toEqual([
      'modules/sparks/src/runtime/system.ts: ../core/index leaves its part',
    ]);
  });

  it('reports a file that imports a module and is no root, in the kernel or in an app', () => {
    const importing = "import * as sparksCore from '@three-studio/sparks/core';";

    expect(found('packages/runtime/src/world/World.ts', importing)).toEqual([
      'packages/runtime/src/world/World.ts: imports the module sparks, and is no composition root',
    ]);
    expect(found('apps/player/src/loading.ts', importing)).toEqual([
      'apps/player/src/loading.ts: imports the module sparks, and is no composition root',
    ]);
    expect(found('apps/player/src/modules.ts', importing)).toEqual([]);
  });

  it('reports a file that names a module, or what one defines, as a value, and is neither the module nor a root', () => {
    const names: Names = {
      owners: new Map([['sparks', 'sparks'], ['sparkEmitter', 'sparks'], ['trail', 'trails']]),
      words: new Map([['trails', new Set(wordsIn({ shape: { type: 'union', label: 'Shape', default: 'sparks', variants: { sparks: { label: 'Sparks', fields: {} } } } }))]]),
    };
    const named = (path: string, source: string): string[] => moduleNameProblems(names, [sparks, trails], roots, [[path, source]]);

    expect(named('packages/editor/src/icons.ts', "const ICONS = { sparkEmitter: Sparkles };\nrank('sparks');")).toEqual([
      'packages/editor/src/icons.ts: names sparkEmitter, which belongs to a module',
      'packages/editor/src/icons.ts: names sparks, which belongs to a module',
    ]);
    // A variable of that name couples nothing, nor does handing it on; a
    // comment may say it, and a longer word is another word.
    expect(
      named('packages/runtime/src/world/World.ts', '// GPU culling, sparks and trails\nconst sparks = 3;\ndraw({ sparks, sparksPerFrame: sparks });'),
    ).toEqual([]);
    // Nor do the options a class is made with, but what is written of one.
    expect(named('packages/editor/src/lines.ts', 'new Lines({ sparks: false, trail() {} });')).toEqual([]);
    expect(named('packages/editor/src/lines.ts', "new Lines({ of: 'sparks', at: { trail: 1 } });\nlines({ sparkEmitter: 1 });")).toEqual([
      'packages/editor/src/lines.ts: names sparkEmitter, which belongs to a module',
      'packages/editor/src/lines.ts: names sparks, which belongs to a module',
      'packages/editor/src/lines.ts: names trail, which belongs to a module',
    ]);
    // Its own, and what a module it declares defines; not the other way round, but in a test.
    expect(named('modules/sparks/src/core/index.ts', "const ids = ['sparkEmitter', 'trail'];")).toEqual([]);
    expect(named('modules/trails/src/core/index.ts', "const ids = ['sparkEmitter', 'trail'];")).toEqual([
      'modules/trails/src/core/index.ts: names sparkEmitter, which belongs to sparks, which it does not declare',
    ]);
    // A word of its own schemas is its own.
    expect(named('modules/trails/src/editor/pane.ts', "const SPARKS = 'sparks';")).toEqual([]);
    expect(named('modules/trails/test/trail.test.ts', "const id = 'sparkEmitter';")).toEqual([]);
    expect(named('apps/player/src/modules.ts', "const line = { id: 'sparks' };")).toEqual([]);
    expect(named('tools/perf/generate/projects.ts', "create(registries, 'sparkEmitter');")).toEqual([]);
    expect(named('test/bench/moduleBench.ts', "componentOf(registries, 'sparkEmitter');")).toEqual([]);
  });

  it('reports a module that runs in a game and says nothing of what it weighs', () => {
    const ambience = moduleOf('ambience', ['core', 'editor']);

    expect(benchProblems([sparks, trails, ambience], new Set(['modules/trails/test/bench.ts']))).toEqual([
      'modules/sparks: has a runtime part, and no test/bench.ts that weighs it',
    ]);
  });

  it('finds none in the tree: every module keeps to its parts, and nothing but the roots knows one', async () => {
    const modules = await modulesOnDisk();
    const sources = files.map((file) => [show(file), readFileSync(file, 'utf8')] as const);
    // The repository's own tests are read for names too: a rule that listed a
    // module's type would be an edit the day the module goes.
    const rootTests = sourceFiles(join(repoRoot, 'test')).map((file) => [show(file), readFileSync(file, 'utf8')] as const);

    expect(moduleImportProblems(modules, IMPORTERS, sources)).toEqual([]);
    expect(moduleNameProblems(await namesOf(modules), modules, IMPORTERS, [...sources, ...rootTests])).toEqual([]);
    expect(benchProblems(modules, new Set(files.map(show)))).toEqual([]);
  });
});

describe('the project and the runtime, which know no asset kind', () => {
  const kinds: ReadonlySet<string> = new Set(['texture', 'prefab']);

  it('reports a kind named as a value where projects are scanned, copied and built, and where a document is drawn and its files are held', () => {
    expect(kindNameProblems(kinds, [['packages/project/src/game/fromFiles.ts', "if (asset.kind === 'prefab') skip();"]])).toEqual([
      'packages/project/src/game/fromFiles.ts: names the asset kind prefab, which is its own parts\' to name',
    ]);
    expect(kindNameProblems(kinds, [['packages/project/src/assets/assetScan.ts', 'const VARIANTS = { texture: capOf };']])).toEqual([
      'packages/project/src/assets/assetScan.ts: names the asset kind texture, which is its own parts\' to name',
    ]);
    expect(kindNameProblems(kinds, [['packages/runtime/src/assets/AssetCache.ts', 'const COSTS = { texture: bytesOf };']])).toEqual([
      'packages/runtime/src/assets/AssetCache.ts: names the asset kind texture, which is its own parts\' to name',
    ]);
  });

  it('leaves a kind\'s own part alone, a kind\'s handle, and what another package says', () => {
    expect(
      kindNameProblems(kinds, [
        ['packages/project/src/kinds/texture.ts', "export const textureBackend = { id: 'texture' };"],
        ['packages/runtime/src/assets/imageLoader.ts', "defineAssetLoader({ id: 'texture', load });"],
        ['packages/project/src/game/fromFiles.ts', 'const prefabs = documentsOf(libraries, prefabKind); // a prefab'],
        ['packages/editor/src/panels/project/face.tsx', "if (asset.kind === 'prefab') draw();"],
      ]),
    ).toEqual([]);
  });

  it('finds none in the tree', () => {
    const registries = createCoreRegistries();
    activateCore(registries);
    const kernelKinds = new Set<string>(registries.assetKinds.values().map(({ id }) => id));
    const sources = files.map((file) => [show(file), readFileSync(file, 'utf8')] as const);

    expect(kernelKinds.size).toBe(2);
    expect(kindNameProblems(kernelKinds, sources)).toEqual([]);
  });
});

// ------------------------------------------------- the names in a project's files

/*
 * A field that takes an asset or an entity holds its id, and its name says so.
 * A light said `mapId` where the nine slots of a material did not, nor a joint
 * for the body it is held to: whoever wrote a script read an id under a name
 * that promised the image. From 1.0.0 a name in a file no longer changes, so a
 * new one is right the first time or wrong for good.
 */

/** Each field of a schema, however deep, that takes an asset or an entity and is not named for the id it holds. */
function referenceNameProblems(owner: string, schema: Schema): string[] {
  const problems: string[] = [];
  const visit = (at: string, name: string, field: SchemaField): void => {
    const [held, suffix] = field.type === 'list' ? [field.item, 'Ids'] : [field, 'Id'];
    if ((held.type === 'asset' || held.type === 'entity') && !name.endsWith(suffix)) {
      problems.push(`${owner}: ${at} holds ${held.type === 'asset' ? 'an asset' : 'an entity'}, and its name does not end in ${suffix}`);
    }
    if (held.type === 'object') visitAll(at, held.fields);
    if (held.type === 'union') {
      for (const [kind, { fields }] of Object.entries(held.variants)) visitAll(`${at}.${kind}`, fields);
    }
  };
  const visitAll = (at: string, fields: Schema): void => {
    for (const [name, field] of Object.entries(fields)) visit(at === '' ? name : `${at}.${name}`, name, field);
  };
  visitAll('', schema);
  return problems;
}

describe("the names in a project's files", () => {
  it('reports a field that takes an asset or an entity and is not named for its id, wherever it sits', () => {
    const map = { type: 'asset', label: 'Map', kind: 'texture' } as const;
    const target = { type: 'entity', label: 'Target' } as const;

    expect(
      referenceNameProblems('sparks', {
        spriteId: map,
        targetId: target,
        stepIds: { type: 'list', label: 'Steps', item: target, default: [] },
        sprite: map,
        look: { type: 'object', label: 'Look', fields: { bump: map, size: { type: 'number', label: 'Size', default: 1 } } },
        aim: { type: 'union', label: 'Aim', default: 'at', variants: { at: { label: 'At', fields: { target } } } },
        steps: { type: 'list', label: 'Steps', item: target, default: [] },
      }),
    ).toEqual([
      'sparks: sprite holds an asset, and its name does not end in Id',
      'sparks: look.bump holds an asset, and its name does not end in Id',
      'sparks: aim.at.target holds an entity, and its name does not end in Id',
      'sparks: steps holds an entity, and its name does not end in Ids',
    ]);
  });

  it('finds none in what the kernel and the modules register', async () => {
    const registries = createCoreRegistries();
    activateCore(registries);
    for (const { id } of inOrder((await modulesOnDisk()).filter(({ parts }) => parts.includes('core')))) await activatePart(id, 'core', registries);

    expect(registries.components.values().length).toBeGreaterThan(5);
    expect([
      ...registries.components.values().flatMap(({ id, schema }) => referenceNameProblems(id, schema)),
      ...registries.assetKinds.values().flatMap(({ id, settings }) => referenceNameProblems(id, settings)),
      ...registries.settings.values().flatMap(({ id, field }) => referenceNameProblems('settings', { [id]: field })),
    ]).toEqual([]);
  });

  /*
   * A setting is saved under its id, so its owner's name is in the project's
   * file for good. One that changed hands kept the id of whoever had it first,
   * and nothing in the file told which module to install.
   */
  it("finds a module's settings under its own name", async () => {
    const strays: string[] = [];
    for (const { id } of (await modulesOnDisk()).filter(({ parts }) => parts.includes('core'))) {
      const registries = createCoreRegistries();
      await activatePart(id, 'core', registries);
      strays.push(...registries.settings.values().flatMap((setting) => (setting.id.startsWith(`${id}.`) ? [] : [`${id}: ${setting.id}`])));
    }
    expect(strays).toEqual([]);
  });
});

// ------------------------------------------------------------ the editor's stores

/*
 * A React read of a store names what it reads. A hook without a selector
 * subscribes to the whole store and renders on every change of it: that is how
 * the Hierarchy came to rebuild every row on each nudge of a gizmo, 422 ms a
 * frame. zustand's `useStore(store)` and a bound hook called bare are both that.
 */

/** The editor's files that subscribe to a whole store, a line each. */
function wholeStoreProblems(sources: readonly (readonly [path: string, source: string])[]): string[] {
  const problems: string[] = [];
  for (const [path, source] of sources) {
    const editor = path.startsWith('packages/editor/src/') || /^modules\/[^/]+\/src\/editor\//.test(path);
    if (!editor) continue;
    const ast = parse(source, { sourceType: 'module', plugins: path.endsWith('.tsx') ? ['typescript', 'jsx'] : ['typescript'] });
    traverseFast(ast, (node) => {
      if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier') return;
      const { name } = node.callee;
      const selectors = name === 'useStore' ? node.arguments.length - 1 : /^use\w*Store$/.test(name) ? node.arguments.length : 1;
      if (selectors < 1) problems.push(`${path}: ${name} without a selector subscribes to the whole store`);
    });
  }
  return problems;
}

describe("the editor's stores", () => {
  it('reports a store read without a selector, in the editor and in a module\'s editor part', () => {
    const found = (path: string, source: string) => wholeStoreProblems([[path, source]]);

    expect(found('packages/editor/src/panels/Probe.tsx', 'const all = useStore(services.play.store);')).toEqual([
      'packages/editor/src/panels/Probe.tsx: useStore without a selector subscribes to the whole store',
    ]);
    expect(found('modules/probe/src/editor/Panel.tsx', 'const all = useDocumentStore();')).toEqual([
      'modules/probe/src/editor/Panel.tsx: useDocumentStore without a selector subscribes to the whole store',
    ]);
    expect(found('packages/editor/src/panels/Probe.tsx', 'useStore(services.play.store, (s) => s.state); useEditorStore((s) => s.selection);')).toEqual([]);
    // A comment may say it; only a call counts.
    expect(found('packages/editor/src/panels/Probe.tsx', '// it used to be `useAssetStore()`')).toEqual([]);
  });

  it('finds none in the tree', () => {
    expect(wholeStoreProblems(files.map((file) => [show(file), readFileSync(file, 'utf8')]))).toEqual([]);
  });
});

// ------------------------------------------------------------- the host's client

/*
 * The preload exposes the host's client as `window.studio`, and one file reads
 * it: the desktop renderer's root, which hands it on — to the launcher as a
 * prop, to an editor window as `services.host`. Read anywhere else, it is a
 * global again: a test has to stub `window` to reach the code, and two windows'
 * worth of services in one test share one host.
 */

/** The one file that reads the preload's `studio`. */
const HOST_READER = 'apps/desktop/src/renderer/src/main.tsx';

/** The files that read `window.studio`, a line each. */
function hostGlobalProblems(sources: readonly (readonly [path: string, source: string])[]): string[] {
  const problems: string[] = [];
  for (const [path, source] of sources) {
    if (path === HOST_READER || !source.includes('studio')) continue;
    const ast = parse(source, { sourceType: 'module', plugins: path.endsWith('.tsx') ? ['typescript', 'jsx'] : ['typescript'] });
    traverseFast(ast, (node) => {
      if (node.type !== 'MemberExpression' && node.type !== 'OptionalMemberExpression') return;
      const { object, property, computed } = node;
      if (object.type === 'Identifier' && object.name === 'window' && !computed && property.type === 'Identifier' && property.name === 'studio') {
        problems.push(`${path}: reads window.studio, which only ${HOST_READER} reads`);
      }
    });
  }
  return problems;
}

describe("the host's client", () => {
  it('reports a file that reads window.studio, and not the desktop root', () => {
    const found = (path: string, source: string) => hostGlobalProblems([[path, source]]);

    expect(found('packages/editor/src/panels/Probe.tsx', 'void window.studio.project.save();')).toEqual([
      `packages/editor/src/panels/Probe.tsx: reads window.studio, which only ${HOST_READER} reads`,
    ]);
    expect(found('modules/probe/src/editor/pane.ts', 'const smoke = window.studio?.smoke;')).toEqual([
      `modules/probe/src/editor/pane.ts: reads window.studio, which only ${HOST_READER} reads`,
    ]);
    expect(found(HOST_READER, 'const host = window.studio;')).toEqual([]);
    // A comment or a string may name it; only a read counts.
    expect(found('packages/editor/src/platform.ts', '// it read `window.studio` once\nconst probe = "typeof window.studio";')).toEqual([]);
  });

  it('finds none in the tree but the desktop root', () => {
    expect(files.map(show)).toContain(HOST_READER);
    expect(hostGlobalProblems(files.map((file) => [show(file), readFileSync(file, 'utf8')]))).toEqual([]);
  });
});

describe('the kernel alone', () => {
  it('is what tsconfig.kernel.json compiles: every package, their paths, and no module', () => {
    // `npm run typecheck` compiles this config after the whole repository's. A
    // kernel file that reached a module would not resolve there — as long as
    // the config holds the packages and nothing else, which is what is held here.
    const config: unknown = JSON.parse(readFileSync(join(repoRoot, 'tsconfig.kernel.json'), 'utf8'));
    const options = isRecord(config) ? config['compilerOptions'] : undefined;

    expect(isRecord(options) ? options['paths'] : undefined).toEqual(KERNEL_TSCONFIG_PATHS);
    expect(isRecord(config) ? config['include'] : undefined).toEqual([
      'packages/*/src/**/*.ts',
      'packages/*/src/**/*.tsx',
      'packages/*/test/**/*.ts',
    ]);
  });
});
