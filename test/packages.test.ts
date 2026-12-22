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
 * version, from source. A consumer installs them from npm instead, each
 * resolving the others through its own `dependencies`. A package left at an
 * older version, or one that accepts a range, lets npm pair an editor with a
 * core it was never built against; a build order that builds a package before
 * one it depends on compiles it against a stale `dist/` (the build configs
 * clear the root's `paths`, so a package resolves its siblings the way a
 * consumer does). None of that shows in a test run, which reads the sources:
 * it shows on npm.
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
}

/** A `package.json` decoded; what it gets wrong is reported instead. */
function manifestOf(path: string, json: unknown): Manifest | string {
  if (!isRecord(json)) return `${path}: is not an object`;
  const { name, version } = json;
  if (typeof name !== 'string') return `${path}: has no name`;
  if (typeof version !== 'string') return `${path}: has no version`;
  const dependsOn = new Map<string, string>();
  for (const block of [json['dependencies'], json['peerDependencies']]) {
    if (!isRecord(block)) continue;
    for (const [dependency, range] of Object.entries(block)) {
      if (typeof range === 'string') dependsOn.set(dependency, range);
    }
  }
  return { path, name, version, published: json['private'] !== true, dependsOn };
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
    for (const [dependency, range] of manifest.dependsOn) {
      if (!dependency.startsWith(SCOPE)) continue;
      if (range !== rootVersion) problems.push(`${path}: depends on ${dependency} at ${range}, not ${rootVersion}`);
      if (built >= 0 && buildOrder.indexOf(dependency) > built) {
        problems.push(`${path}: build:packages builds ${name} before ${dependency}`);
      }
    }
  }
  return problems;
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
  const manifest = (name: string, dependsOn: Record<string, string> = {}, published = true): Manifest => ({
    path: `packages/${name}/package.json`,
    name: `${SCOPE}${name}`,
    version: '1.2.0',
    published,
    dependsOn: new Map(Object.entries(dependsOn)),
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

  it('finds none in the tree: every package at the root\'s version, pinned, and built after what it needs', () => {
    const root = readJson('package.json');
    const version = isRecord(root) ? root['version'] : undefined;
    const scripts = isRecord(root) ? root['scripts'] : undefined;
    const script = isRecord(scripts) ? scripts['build:packages'] : undefined;
    expect(typeof version).toBe('string');
    expect(typeof script).toBe('string');

    const manifests = workspaceManifests();
    expect(manifests.filter((found) => typeof found === 'string')).toEqual([]);
    expect(
      packageProblems(
        typeof version === 'string' ? version : '',
        buildOrderOf(typeof script === 'string' ? script : ''),
        manifests.filter((found) => typeof found !== 'string'),
      ),
    ).toEqual([]);
  });
});
