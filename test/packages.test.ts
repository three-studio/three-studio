import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isRecord } from '@three-studio/core';
import { describe, expect, it } from 'vitest';

/*
 * The published packages move in step.
 *
 * The kernel is published as several packages — core, host-api, project,
 * runtime, ui, the editor — that are only ever tested together, at one
 * version, from source; and with them the command line, which bundles some. A
 * consumer installs them from npm instead, each resolving the others through
 * its own `dependencies`. A package left at an older version, or one that
 * accepts a range, lets npm pair an editor with a core it was never built
 * against; a build order that builds a package before one it depends on
 * compiles it against a stale `dist/` (the build configs clear the root's
 * `paths`, so a package resolves its siblings the way a consumer does). None
 * of that shows in a test run, which reads the sources: it shows on npm.
 *
 * So do the three tools that write a build's bytes. The editor and the command
 * line each install their own, and promise the same build: an image scaled by
 * one version of sharp and the same one scaled by the next are two files.
 */

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const SCOPE = '@three-studio/';

/** What these rules read of a workspace's `package.json`. */
interface Manifest {
  /** From the repository's root, for the messages. */
  readonly path: string;
  readonly name: string;
  readonly version: string;
  readonly published: boolean;
  /** Its dependencies and peer dependencies, by name. */
  readonly dependsOn: ReadonlyMap<string, string>;
  /** Those it is built and tested with, by name. */
  readonly developsWith: ReadonlyMap<string, string>;
}

/** What scales a build's images, compiles its scripts and packs its models. */
const BUILD_TOOLS = ['sharp', 'esbuild', 'meshoptimizer'];

/** A `package.json` decoded; what it gets wrong is reported instead. */
function manifestOf(path: string, json: unknown): Manifest | string {
  if (!isRecord(json)) return `${path}: is not an object`;
  const { name, version } = json;
  if (typeof name !== 'string') return `${path}: has no name`;
  if (typeof version !== 'string') return `${path}: has no version`;
  const named = (...blocks: readonly string[]): ReadonlyMap<string, string> =>
    new Map(
      blocks
        .map((block) => json[block])
        .filter(isRecord)
        .flatMap((block) => Object.entries(block).flatMap(([dependency, range]) => (typeof range === 'string' ? [[dependency, range]] : []))),
    );
  return {
    path,
    name,
    version,
    published: json['private'] !== true,
    dependsOn: named('dependencies', 'peerDependencies'),
    developsWith: named('devDependencies'),
  };
}

/** The packages `build:packages` builds, in its order. */
function buildOrderOf(script: string): string[] {
  return [...script.matchAll(/--workspace (\S+)/g)].map((match) => match[1] ?? '');
}

/** What keeps the packages from moving in step, a line each. */
function packageProblems(rootVersion: string, buildOrder: readonly string[], manifests: readonly Manifest[]): string[] {
  const problems: string[] = [];
  for (const manifest of manifests) {
    const { path, name, version } = manifest;
    if (version !== rootVersion) problems.push(`${path}: is at ${version}, the repository at ${rootVersion}`);
    if (!manifest.published) continue;

    const built = buildOrder.indexOf(name);
    if (built < 0) problems.push(`${path}: ${name} is not built by build:packages`);
    for (const [dependency, range] of [...manifest.dependsOn, ...manifest.developsWith]) {
      if (!dependency.startsWith(SCOPE)) continue;
      if (range !== rootVersion) problems.push(`${path}: depends on ${dependency} at ${range}, not ${rootVersion}`);
      if (built >= 0 && buildOrder.indexOf(dependency) > built) {
        problems.push(`${path}: build:packages builds ${name} before ${dependency}`);
      }
    }
  }
  return problems;
}

/** What lets two workspaces write a build with two versions of one tool, a line each. */
function toolProblems(manifests: readonly Manifest[]): string[] {
  return BUILD_TOOLS.flatMap((tool) => {
    const taken = manifests.flatMap(({ path, dependsOn, developsWith }) => {
      const range = dependsOn.get(tool) ?? developsWith.get(tool);
      return range === undefined ? [] : [{ path, range }];
    });
    const [first] = taken;
    return taken.flatMap(({ path, range }) => {
      if (!/^\d+\.\d+\.\d+$/.test(range)) return [`${path}: takes ${tool} at ${range}, not at one version`];
      return range === first?.range ? [] : [`${path}: takes ${tool} at ${range}, and ${first?.path} at ${first?.range}`];
    });
  });
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(join(repoRoot, path), 'utf8'));
}

/** Every workspace's manifest, read from disk: a new package is held to the rules the day it appears. */
function workspaceManifests(): (Manifest | string)[] {
  return ['packages', 'modules', 'apps'].flatMap((folder) =>
    readdirSync(join(repoRoot, folder))
      .map((name) => `${folder}/${name}/package.json`)
      .filter((path) => existsSync(join(repoRoot, path)))
      .map((path) => manifestOf(path, readJson(path))),
  );
}

describe('the packages', () => {
  const manifest = (
    name: string,
    dependsOn: Record<string, string> = {},
    published = true,
    developsWith: Record<string, string> = {},
  ): Manifest => ({
    path: `packages/${name}/package.json`,
    name: `${SCOPE}${name}`,
    version: '1.2.0',
    published,
    dependsOn: new Map(Object.entries(dependsOn)),
    developsWith: new Map(Object.entries(developsWith)),
  });
  const order = ['@three-studio/core', '@three-studio/host-api', '@three-studio/editor'];

  it('reports a package out of step with the repository, published or not', () => {
    expect(packageProblems('1.3.0', order, [manifest('core'), manifest('desktop', {}, false)])).toEqual([
      'packages/core/package.json: is at 1.2.0, the repository at 1.3.0',
      'packages/desktop/package.json: is at 1.2.0, the repository at 1.3.0',
    ]);
  });

  it('reports a published package that takes a sibling at a range, or at another version', () => {
    const editor = manifest('editor', { '@three-studio/core': '^1.2.0', '@three-studio/host-api': '1.1.0', react: '^19.0.0' });
    expect(packageProblems('1.2.0', order, [editor])).toEqual([
      'packages/editor/package.json: depends on @three-studio/core at ^1.2.0, not 1.2.0',
      'packages/editor/package.json: depends on @three-studio/host-api at 1.1.0, not 1.2.0',
    ]);
    // One it bundles is not installed beside it, and is still the one it ships.
    const cli = manifest('editor', {}, true, { '@three-studio/core': '*', vite: '^7.0.0' });
    expect(packageProblems('1.2.0', order, [cli])).toEqual([
      'packages/editor/package.json: depends on @three-studio/core at *, not 1.2.0',
    ]);
  });

  it('reports a build order that builds a package before one it depends on, or not at all', () => {
    const hostApi = manifest('host-api', { '@three-studio/core': '1.2.0' });
    expect(packageProblems('1.2.0', ['@three-studio/host-api', '@three-studio/core'], [hostApi, manifest('ui')])).toEqual([
      'packages/host-api/package.json: build:packages builds @three-studio/host-api before @three-studio/core',
      'packages/ui/package.json: @three-studio/ui is not built by build:packages',
    ]);
  });

  it('leaves an app, which is not published, to take its siblings as it likes', () => {
    expect(packageProblems('1.2.0', order, [manifest('desktop', { '@three-studio/core': '*' }, false)])).toEqual([]);
  });

  it('reports a tool that writes a build taken at two versions, or at a range, whatever takes it', () => {
    const project = manifest('project', { sharp: '0.35.6', esbuild: '0.28.1', three: '^0.185.0' });
    const cli = manifest('cli', { sharp: '0.35.7', esbuild: '0.28.1' }, false);
    const ui = manifest('ui', {}, true, { esbuild: '^0.28.1' });
    expect(toolProblems([project, cli, ui])).toEqual([
      'packages/cli/package.json: takes sharp at 0.35.7, and packages/project/package.json at 0.35.6',
      'packages/ui/package.json: takes esbuild at ^0.28.1, not at one version',
    ]);
  });

  it('finds none in the tree: every package at the root\'s version, pinned, and built after what it needs', () => {
    const root = readJson('package.json');
    const version = isRecord(root) ? root['version'] : undefined;
    const scripts = isRecord(root) ? root['scripts'] : undefined;
    const script = isRecord(scripts) ? scripts['build:packages'] : undefined;
    expect(typeof version).toBe('string');
    expect(typeof script).toBe('string');

    const found = workspaceManifests();
    expect(found.filter((decoded) => typeof decoded === 'string')).toEqual([]);
    const manifests = found.filter((decoded) => typeof decoded !== 'string');
    const order = buildOrderOf(typeof script === 'string' ? script : '');
    expect(packageProblems(typeof version === 'string' ? version : '', order, manifests)).toEqual([]);
    expect(toolProblems(manifests)).toEqual([]);
    // Taken by several, or the rule above holds nothing.
    for (const tool of BUILD_TOOLS) expect(manifests.filter(({ dependsOn }) => dependsOn.has(tool)).length).toBeGreaterThan(1);
  });
});
