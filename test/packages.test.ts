import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENGINE_VERSION } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { manifestOf, manifestsIn, packagesInOrder, type Manifest } from '../tools/packages/manifests.ts';
import { MODULE_PARTS, WORKSPACE_PACKAGE_NAMES } from '../workspace-aliases';
import { packageOf, specifiersIn } from './specifiers';

/*
 * What npm installs, held to what the sources are.
 *
 * The kernel's packages and the modules are only ever run from source here, side
 * by side: an alias reads a package nobody declared, one `node_modules` holds
 * what every other asked for, and a file left out of a package is still on the
 * disk. Whoever installs them has none of the three, and finds out at a build,
 * or at the first use. So each manifest is read against its folder: it declares
 * what its sources import and nothing else, gives an entry for each part, and
 * ships what a package is read with.
 *
 * And they move in step. They are only tested together, at one version: a
 * package left at an older one, or that takes a sibling at a range, lets npm
 * pair an editor with a core it was never built against. So do the three tools
 * that write a build's bytes. The editor and the command line each install their
 * own, and promise the same build: an image scaled by one version of sharp and
 * the same one scaled by the next are two files.
 */

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const SCOPE = '@three-studio/';
const EXACT = /^\d+\.\d+\.\d+$/;

/** What scales a build's images, compiles its scripts and packs its models. */
const BUILD_TOOLS = ['sharp', 'esbuild', 'meshoptimizer'];

/**
 * What an app holds one copy of, and a module takes from it: a second React
 * makes its hooks throw, a second three fails every `instanceof`, a second
 * kernel holds registries nobody filled.
 */
const HELD_ONCE: ReadonlySet<string> = new Set([
  ...WORKSPACE_PACKAGE_NAMES.map((name) => `${SCOPE}${name}`),
  'three',
  'react',
  'lucide-react',
  'zustand',
]);

/** A package's own files, by their paths in its folder, with their text. */
type Files = ReadonlyMap<string, string>;

/** The packages one file of a package takes from: types, `import()`s and stylesheets count as any. */
function takenBy(path: string, text: string): string[] {
  const specifiers = path.endsWith('.css') ? [...text.matchAll(/^@import '([^']+)'/gm)].map((match) => match[1] ?? '') : specifiersIn(text);
  // What the compiler writes for a tag, and no source does.
  if (path.endsWith('.tsx')) specifiers.push('react/jsx-runtime');
  return specifiers.filter((specifier) => !/^(\.|node:)/.test(specifier)).map(packageOf);
}

/** What a package's sources take and its manifest does not say, and the other way round, a line each. */
function needProblems({ folder, name, needs }: Manifest, files: Files): string[] {
  const taken = new Map<string, string>();
  for (const [path, text] of files) {
    if (!path.startsWith('src/')) continue;
    for (const other of takenBy(path, text)) if (other !== name && !taken.has(other)) taken.set(other, path);
  }
  return [
    ...[...taken].filter(([other]) => !needs.has(other)).map(([other, path]) => `${folder}: ${path} imports ${other}, which it does not declare`),
    ...[...needs.keys()].filter((other) => !taken.has(other)).map((other) => `${folder}: declares ${other}, and imports it nowhere`),
  ];
}

/** The modules' own rule: what the app holds once is the app's to bring, the rest comes with the module. */
function peerProblems({ folder, needs }: Manifest): string[] {
  if (!folder.startsWith('modules/')) return [];
  return [...needs].flatMap(([other, { kind, range }]) => {
    // Core alone is needed by every part: a game brings neither React nor the editor.
    const wanted = other === `${SCOPE}core` ? 'peer' : HELD_ONCE.has(other) ? 'optional peer' : 'dependency';
    if (kind !== wanted) return [`${folder}: takes ${other} as ${kind}, not as ${wanted}`];
    return wanted === 'dependency' && !EXACT.test(range) ? [`${folder}: takes ${other} at ${range}, not at one version`] : [];
  });
}

/**
 * What a package's `exports` leave out of its entries, or give besides them, a
 * line each. A module's `player` part has none: it is a script a page runs, not
 * something to import, and the module's own `build` makes it.
 */
function entryProblems({ folder, exports, build }: Manifest, files: Files): string[] {
  const own = MODULE_PARTS.filter((part) => files.has(`src/${part}/index.ts`));
  const parts = files.has('src/index.ts') ? [''] : own.filter((part) => part !== 'player').map((part) => `/${part}`);
  const wanted = new Map(parts.map((part) => [`.${part}`, { types: `./dist${part}/index.d.ts`, file: `./dist${part}/index.js` }]));
  const besides = ['./package.json', ...(files.has('src/styles.css') ? ['./styles.css'] : [])];
  return [
    ...[...wanted].flatMap(([entry, { types, file }]) => {
      const given = exports.get(entry);
      if (given === undefined) return [`${folder}: has no entry ${entry}`];
      return given.types === types && given.file === file ? [] : [`${folder}: ${entry} gives ${given.types} and ${given.file}, not ${types} and ${file}`];
    }),
    ...(own.includes('player') && build === undefined ? [`${folder}: has a player part, and no build script that makes it`] : []),
    ...besides.filter((entry) => !exports.has(entry)).map((entry) => `${folder}: has no entry ${entry}`),
    ...[...exports.keys()].filter((entry) => !wanted.has(entry) && !besides.includes(entry)).map((entry) => `${folder}: gives ${entry}, which it does not have`),
  ];
}

/** What a package is found by, its page on npm and its terms. */
function paperProblems({ folder, name }: Manifest, files: Files): string[] {
  const wanted = `${SCOPE}${folder.split('/')[1]}`;
  return [
    ...(name === wanted ? [] : [`${folder}: is named ${name}, not ${wanted}`]),
    ...['README.md', 'LICENSE'].filter((paper) => !files.has(paper)).map((paper) => `${folder}: has no ${paper}`),
  ];
}

/** What keeps the workspaces from moving in step, a line each. */
function stepProblems(rootVersion: string, manifests: readonly Manifest[]): string[] {
  const problems: string[] = [];
  for (const { folder, version, published, needs, developsWith } of manifests) {
    if (version !== rootVersion) problems.push(`${folder}: is at ${version}, the repository at ${rootVersion}`);
    if (!published) continue;
    for (const [other, range] of [...[...needs].map(([taken, need]) => [taken, need.range] as const), ...developsWith]) {
      if (other.startsWith(SCOPE) && range !== rootVersion) problems.push(`${folder}: takes ${other} at ${range}, not at ${rootVersion}`);
    }
  }
  return problems;
}

/** What lets two workspaces write a build with two versions of one tool, a line each. */
function toolProblems(manifests: readonly Manifest[]): string[] {
  return BUILD_TOOLS.flatMap((tool) => {
    const taken = manifests.flatMap(({ folder, needs, developsWith }) => {
      const range = needs.get(tool)?.range ?? developsWith.get(tool);
      return range === undefined ? [] : [{ folder, range }];
    });
    const [first] = taken;
    return taken.flatMap(({ folder, range }) => {
      if (!EXACT.test(range)) return [`${folder}: takes ${tool} at ${range}, not at one version`];
      return range === first?.range ? [] : [`${folder}: takes ${tool} at ${range}, and ${first?.folder} at ${first?.range}`];
    });
  });
}

/** The files of a package on disk that these rules read: its sources, and what lies beside its manifest. */
function filesOf({ folder }: Manifest): Files {
  const root = join(repoRoot, folder);
  const listed = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isFile()).map(({ name }) => name);
  const sources = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' })
    .filter((path) => /\.(?:tsx?|css)$/.test(path))
    .map((path) => `src/${path}`);
  return new Map([...listed, ...sources].map((path) => [path, readFileSync(join(root, path), 'utf8')]));
}

/** A manifest made up, at one version. */
const manifest = (folder: string, blocks: Record<string, unknown> = {}): Manifest =>
  manifestOf(folder, { name: `${SCOPE}${folder.split('/')[1]}`, version: '1.2.0', ...blocks });

describe("a package's manifest", () => {
  const files = (sources: Record<string, string>): Files => new Map(Object.entries(sources));

  it('is reported when a source imports what it does not declare, in a type and in a sheet as anywhere', () => {
    const kit = manifest('packages/kit', { peerDependencies: { react: '^19.0.0' } });
    const sources = files({
      'src/index.ts': "export { Menu } from './Menu';\nexport type { Mesh } from 'three/webgpu';",
      'src/sticks.ts': "type Sticks = typeof import('nipplejs');",
      'src/styles.css': "@import 'tailwindcss';\n@import './tokens.css';\n@source '.';",
      'src/Menu.tsx': 'export const Menu = () => <ul />;',
      'src/files.ts': "import { readFile } from 'node:fs/promises';\nimport { Menu } from '@three-studio/kit';",
    });

    expect(needProblems(kit, sources)).toEqual([
      'packages/kit: src/index.ts imports three, which it does not declare',
      'packages/kit: src/sticks.ts imports nipplejs, which it does not declare',
      'packages/kit: src/styles.css imports tailwindcss, which it does not declare',
    ]);
  });

  it('is reported when it declares what nothing it ships imports', () => {
    const kit = manifest('packages/kit', { dependencies: { qr: '0.7.0', 'left-pad': '1.3.0' }, peerDependencies: { three: '^0.185.0' } });
    const sources = files({ 'src/index.ts': "import encode from 'qr';", 'test/x.test.ts': "import { Mesh } from 'three';" });

    expect(needProblems(kit, sources)).toEqual([
      'packages/kit: declares left-pad, and imports it nowhere',
      'packages/kit: declares three, and imports it nowhere',
    ]);
  });

  it('is reported when a part has no entry, an entry no part, or one gives another file than its own', () => {
    const entry = (part: string) => ({ types: `./dist/${part}/index.d.ts`, import: `./dist/${part}/index.js` });
    const sparks = manifest('modules/sparks', { exports: { './core': entry('core'), './editor': entry('runtime'), './deep': entry('deep') } });
    const parts = files({ 'src/core/index.ts': '', 'src/runtime/index.ts': '', 'src/editor/index.ts': '', 'src/core/deep/index.ts': '' });

    expect(entryProblems(sparks, parts)).toEqual([
      'modules/sparks: has no entry ./runtime',
      'modules/sparks: ./editor gives ./dist/runtime/index.d.ts and ./dist/runtime/index.js, not ./dist/editor/index.d.ts and ./dist/editor/index.js',
      'modules/sparks: has no entry ./package.json',
      'modules/sparks: gives ./deep, which it does not have',
    ]);
    const kit = manifest('packages/kit', {
      exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' }, './package.json': './package.json' },
    });
    expect(entryProblems(kit, files({ 'src/index.ts': '', 'src/menu/index.ts': '', 'src/styles.css': '' }))).toEqual([
      'packages/kit: has no entry ./styles.css',
    ]);
  });

  it('is reported when a player part has an entry, or nothing that builds it', () => {
    const player = { types: './dist/player/index.d.ts', import: './dist/player/index.js' };
    const parts = files({ 'src/player/index.ts': '' });

    expect(entryProblems(manifest('modules/lanterns', { exports: { './player': player, './package.json': './package.json' } }), parts)).toEqual([
      'modules/lanterns: has a player part, and no build script that makes it',
      'modules/lanterns: gives ./player, which it does not have',
    ]);
    const built = { exports: { './package.json': './package.json' }, scripts: { build: 'vite build' } };
    expect(entryProblems(manifest('modules/lanterns', built), parts)).toEqual([]);
  });

  it('is reported when a module brings what the app holds once, or has it bring what is its own', () => {
    const sparks = manifest('modules/sparks', {
      dependencies: { three: '0.185.1', nipplejs: '^1.0.4', '@three-studio/trails': '1.2.0' },
      peerDependencies: { '@three-studio/core': '1.2.0', '@three-studio/editor': '1.2.0', react: '^19.0.0', qr: '0.7.0' },
      peerDependenciesMeta: { react: { optional: true } },
    });

    expect(peerProblems(sparks)).toEqual([
      'modules/sparks: takes three as dependency, not as optional peer',
      'modules/sparks: takes nipplejs at ^1.0.4, not at one version',
      'modules/sparks: takes @three-studio/editor as peer, not as optional peer',
      'modules/sparks: takes qr as peer, not as dependency',
    ]);
    // The kernel's packages take each other as npm installs them, each at one version.
    expect(peerProblems(manifest('packages/kit', { dependencies: { '@three-studio/core': '1.2.0' } }))).toEqual([]);
  });

  it('is reported when it is not named after its folder, which has no page to show, or no terms', () => {
    expect(paperProblems(manifest('modules/sparks', { name: '@three-studio/sparkles' }), files({ 'src/core/index.ts': '' }))).toEqual([
      'modules/sparks: is named @three-studio/sparkles, not @three-studio/sparks',
      'modules/sparks: has no README.md',
      'modules/sparks: has no LICENSE',
    ]);
  });

  it('is right in the tree, whichever the package', () => {
    const packages = [...manifestsIn(repoRoot, 'packages'), ...manifestsIn(repoRoot, 'modules')];
    const problems = packages.flatMap((read) => {
      const own = filesOf(read);
      return [...needProblems(read, own), ...peerProblems(read), ...entryProblems(read, own), ...paperProblems(read, own)];
    });

    expect(problems).toEqual([]);
    // One left private is built by nobody, and missed by whoever installs the rest.
    expect(packages.filter(({ published }) => !published)).toEqual([]);
  });
});

describe('the packages, in step', () => {
  it('reports a workspace at another version than the repository, published or not', () => {
    expect(stepProblems('1.3.0', [manifest('packages/core'), manifest('apps/desktop', { private: true })])).toEqual([
      'packages/core: is at 1.2.0, the repository at 1.3.0',
      'apps/desktop: is at 1.2.0, the repository at 1.3.0',
    ]);
  });

  it('reports a package that takes a sibling at a range, or at another version', () => {
    const editor = manifest('packages/editor', {
      dependencies: { '@three-studio/core': '^1.2.0', react: '^19.0.0' },
      peerDependencies: { '@three-studio/host-api': '1.1.0' },
    });
    expect(stepProblems('1.2.0', [editor])).toEqual([
      'packages/editor: takes @three-studio/core at ^1.2.0, not at 1.2.0',
      'packages/editor: takes @three-studio/host-api at 1.1.0, not at 1.2.0',
    ]);
    // One it bundles is not installed beside it, and is still the one it ships.
    const cli = manifest('apps/cli', { devDependencies: { '@three-studio/core': '*', vite: '^7.0.0' } });
    expect(stepProblems('1.2.0', [cli])).toEqual(['apps/cli: takes @three-studio/core at *, not at 1.2.0']);
  });

  it('leaves an app, which is not published, to take its siblings as it likes', () => {
    expect(stepProblems('1.2.0', [manifest('apps/desktop', { private: true, dependencies: { '@three-studio/core': '*' } })])).toEqual([]);
  });

  it('reports a tool that writes a build taken at two versions, or at a range, whatever takes it', () => {
    const project = manifest('packages/project', { dependencies: { sharp: '0.35.6', esbuild: '0.28.1', three: '^0.185.0' } });
    const cli = manifest('apps/cli', { private: true, dependencies: { sharp: '0.35.7', esbuild: '0.28.1' } });
    const ui = manifest('packages/ui', { devDependencies: { esbuild: '^0.28.1' } });
    expect(toolProblems([project, cli, ui])).toEqual([
      'apps/cli: takes sharp at 0.35.7, and packages/project at 0.35.6',
      'packages/ui: takes esbuild at ^0.28.1, not at one version',
    ]);
  });

  it("finds none in the tree: one number, the engine's own included, and one version of each tool", () => {
    const root = manifestOf('.', JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')));
    const manifests = ['packages', 'modules', 'apps'].flatMap((folder) => manifestsIn(repoRoot, folder));

    expect(stepProblems(root.version, manifests)).toEqual([]);
    expect(ENGINE_VERSION).toBe(root.version);
    expect(toolProblems([root, ...manifests])).toEqual([]);
    // Taken by several, or the rule above holds nothing.
    for (const tool of BUILD_TOOLS) expect(manifests.filter(({ needs }) => needs.has(tool)).length).toBeGreaterThan(1);
    // The command line's bundle holds sources, and is built last.
    expect(packagesInOrder(repoRoot).at(-1)?.name).toBe('@three-studio/cli');
  });
});
