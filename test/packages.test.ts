import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { manifestOf, manifestsIn, packagesInOrder, type Manifest } from '../tools/packages/manifests.ts';

/*
 * The published packages move in step.
 *
 * The kernel is published as several packages — core, host-api, project,
 * runtime, ui, the editor — that are only ever tested together, at one
 * version, from source; and with them the command line, which bundles some. A
 * consumer installs them from npm instead, each resolving the others through
 * its own `dependencies`. A package left at an older version, or one that
 * accepts a range, lets npm pair an editor with a core it was never built
 * against. None of that shows in a test run, which reads the sources: it shows
 * on npm. The order they are built in is no rule to hold: it is worked out from
 * what each declares (`tools/packages/manifests.ts`).
 *
 * So do the three tools that write a build's bytes. The editor and the command
 * line each install their own, and promise the same build: an image scaled by
 * one version of sharp and the same one scaled by the next are two files.
 */

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const SCOPE = '@three-studio/';

/** What scales a build's images, compiles its scripts and packs its models. */
const BUILD_TOOLS = ['sharp', 'esbuild', 'meshoptimizer'];

/** What keeps the packages from moving in step, a line each. */
function packageProblems(rootVersion: string, manifests: readonly Manifest[]): string[] {
  const problems: string[] = [];
  for (const { folder, version, published, dependsOn, developsWith } of manifests) {
    if (version !== rootVersion) problems.push(`${folder}: is at ${version}, the repository at ${rootVersion}`);
    if (!published) continue;
    for (const [dependency, range] of [...dependsOn, ...developsWith]) {
      if (dependency.startsWith(SCOPE) && range !== rootVersion) {
        problems.push(`${folder}: depends on ${dependency} at ${range}, not ${rootVersion}`);
      }
    }
  }
  return problems;
}

/** What lets two workspaces write a build with two versions of one tool, a line each. */
function toolProblems(manifests: readonly Manifest[]): string[] {
  return BUILD_TOOLS.flatMap((tool) => {
    const taken = manifests.flatMap(({ folder, dependsOn, developsWith }) => {
      const range = dependsOn.get(tool) ?? developsWith.get(tool);
      return range === undefined ? [] : [{ folder, range }];
    });
    const [first] = taken;
    return taken.flatMap(({ folder, range }) => {
      if (!/^\d+\.\d+\.\d+$/.test(range)) return [`${folder}: takes ${tool} at ${range}, not at one version`];
      return range === first?.range ? [] : [`${folder}: takes ${tool} at ${range}, and ${first?.folder} at ${first?.range}`];
    });
  });
}

describe('the packages', () => {
  const manifest = (name: string, blocks: Record<string, unknown> = {}): Manifest =>
    manifestOf(`packages/${name}`, { name: `${SCOPE}${name}`, version: '1.2.0', ...blocks });

  it('reports a package out of step with the repository, published or not', () => {
    expect(packageProblems('1.3.0', [manifest('core'), manifest('desktop', { private: true })])).toEqual([
      'packages/core: is at 1.2.0, the repository at 1.3.0',
      'packages/desktop: is at 1.2.0, the repository at 1.3.0',
    ]);
  });

  it('reports a published package that takes a sibling at a range, or at another version', () => {
    const editor = manifest('editor', {
      dependencies: { '@three-studio/core': '^1.2.0', '@three-studio/host-api': '1.1.0', react: '^19.0.0' },
    });
    expect(packageProblems('1.2.0', [editor])).toEqual([
      'packages/editor: depends on @three-studio/core at ^1.2.0, not 1.2.0',
      'packages/editor: depends on @three-studio/host-api at 1.1.0, not 1.2.0',
    ]);
    // One it bundles is not installed beside it, and is still the one it ships.
    const cli = manifest('cli', { devDependencies: { '@three-studio/core': '*', vite: '^7.0.0' } });
    expect(packageProblems('1.2.0', [cli])).toEqual(['packages/cli: depends on @three-studio/core at *, not 1.2.0']);
  });

  it('leaves an app, which is not published, to take its siblings as it likes', () => {
    const desktop = manifest('desktop', { private: true, dependencies: { '@three-studio/core': '*' } });
    expect(packageProblems('1.2.0', [desktop])).toEqual([]);
  });

  it('reports a tool that writes a build taken at two versions, or at a range, whatever takes it', () => {
    const project = manifest('project', { dependencies: { sharp: '0.35.6', esbuild: '0.28.1', three: '^0.185.0' } });
    const cli = manifest('cli', { private: true, dependencies: { sharp: '0.35.7', esbuild: '0.28.1' } });
    const ui = manifest('ui', { devDependencies: { esbuild: '^0.28.1' } });
    expect(toolProblems([project, cli, ui])).toEqual([
      'packages/cli: takes sharp at 0.35.7, and packages/project at 0.35.6',
      'packages/ui: takes esbuild at ^0.28.1, not at one version',
    ]);
  });

  it("finds none in the tree: every package at the root's version, its siblings pinned to it", () => {
    const root = manifestOf('.', JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')));
    const manifests = ['packages', 'modules', 'apps'].flatMap((folder) => manifestsIn(repoRoot, folder));

    expect(packageProblems(root.version, manifests)).toEqual([]);
    expect(toolProblems([root, ...manifests])).toEqual([]);
    // Taken by several, or the rule above holds nothing.
    for (const tool of BUILD_TOOLS) expect(manifests.filter(({ dependsOn }) => dependsOn.has(tool)).length).toBeGreaterThan(1);
    // The command line's bundle holds sources, and is built last.
    expect(packagesInOrder(repoRoot).map(({ name }) => name).slice(-2)).toEqual(['@three-studio/editor', '@three-studio/cli']);
  });
});
