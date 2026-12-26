import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixedId } from '@three-studio/core';
import { readPlayerModules } from '@three-studio/project/build/playerModules';
import { describe, expect, it } from 'vitest';
import { MODULES, type GameModule } from '../../../apps/player/src/modules';
import * as samplesCore from '../../../test/samples/core';
import * as samplesRuntime from '../../../test/samples/runtime';
import { manifestOf } from '../../packages/manifests.ts';
import { chunkName } from '../chunks';
import { modulesJson, playerModulesOf, whatEachBrings } from '../modulesJson';

/*
 * What the player's build says of its modules, for an export to choose from:
 * which files each one is, read off the bundler's graph, and what each brings,
 * learned by activating it.
 */

/** A chunk of a made-up build: the file it is, what it was cut for, and what it imports, now and later. */
const chunk = (fileName: string, facadeModuleId: string | null, imports: readonly string[] = [], dynamicImports: readonly string[] = []) => ({
  fileName,
  facadeModuleId,
  isEntry: fileName === 'main.js',
  imports: [...imports],
  dynamicImports: [...dynamicImports],
});

const part = (path: string): string => `/repo/modules/${path}/index.ts`;

const nothing = { needs: [], types: [], kinds: [], members: [] };

describe('the files of each module, off the chunks of a build', () => {
  // Sparks draws over trails, and loads a table the first time one flies; what
  // the two share is a chunk of its own, and the kernel reads images later.
  const chunks = [
    chunk('main.js', '/repo/apps/player/index.html', ['vendor.js'], ['trails.core.js', 'trails.runtime.js', 'sparks.runtime.js', 'hdr.js']),
    chunk('vendor.js', null),
    chunk('hdr.js', '/repo/packages/runtime/src/hdr.ts', ['main.js', 'half.js']),
    chunk('half.js', null),
    chunk('trails.core.js', part('trails/src/core'), ['main.js']),
    chunk('trails.runtime.js', part('trails/src/runtime'), ['main.js', 'trails.core.js', 'shared.js']),
    chunk('shared.js', null, ['vendor.js', 'half.js']),
    chunk('sparks.runtime.js', part('sparks/src/runtime'), ['main.js', 'trails.runtime.js'], ['table.js']),
    chunk('table.js', '/repo/modules/sparks/src/runtime/table.ts', ['main.js', 'shared.js', 'numbers.js']),
    chunk('numbers.js', null),
  ];
  const modules = playerModulesOf([{ id: 'trails', ...nothing }, { id: 'sparks', ...nothing, needs: ['trails'] }], chunks);

  it('are what importing its parts loads, what it shares with another included', () => {
    expect(modules.map(({ id, files }) => [id, files])).toEqual([
      ['trails', ['shared.js', 'trails.core.js', 'trails.runtime.js']],
      ['sparks', ['shared.js', 'sparks.runtime.js', 'trails.core.js', 'trails.runtime.js']],
    ]);
  });

  it('are apart from what it loads at a first use', () => {
    expect(modules.map(({ id, later }) => [id, later])).toEqual([
      ['trails', []],
      ['sparks', ['numbers.js', 'table.js']],
    ]);
  });

  it('are never the kernel’s, which every game has: what the page loads, and what it loads at a first use of its own', () => {
    const named = new Set(modules.flatMap(({ files, later }) => [...files, ...later]));

    expect(chunks.map(({ fileName }) => fileName).filter((file) => !named.has(file))).toEqual(['main.js', 'vendor.js', 'hdr.js', 'half.js']);
  });
});

describe('what each module of the player brings', () => {
  it('is what activating it after the kernel registers, and the modules its package.json declares', async () => {
    const trails: GameModule = {
      id: 'trails',
      core: async () => samplesCore.activateProgram,
      runtime: async () => samplesRuntime.activateProgram,
    };
    const sparks: GameModule = {
      id: 'sparks',
      core: async () => (registries) => {
        registries.components.register(samplesCore.beaconType);
        registries.assetKinds.register(samplesCore.signalKind);
      },
      runtime: async () => (registries) => {
        const members = { spark: '    readonly spark: number;', onSpark: '    onSpark?(): void;' };
        registries.scriptMembers.register({ id: fixedId('scriptMembers', 'sparks'), members, types: '', install: () => ({ dispose: () => {} }) });
      },
    };
    const manifests = [
      manifestOf('modules/trails', { name: '@three-studio/trails', version: '1.2.0', peerDependencies: { '@three-studio/core': '1.2.0' } }),
      manifestOf('modules/sparks', { name: '@three-studio/sparks', version: '1.2.0', dependencies: { '@three-studio/trails': '1.2.0', esbuild: '1.0.0' } }),
    ];

    expect(await whatEachBrings([trails, sparks], manifests)).toEqual([
      { id: 'trails', needs: [], types: ['sample.runner'], kinds: ['sample.program'], members: [] },
      { id: 'sparks', needs: ['trails'], types: ['sample.beacon'], kinds: ['sample.signal'], members: ['spark', 'onSpark'] },
    ]);
  });

  it('is read by an export as the build wrote it: every module on disk, each with something to choose it by', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'studio-player-'));
    const parts = MODULES.map(({ id }) => chunk(`${id}.core.js`, part(`${id}/src/core`)));
    await writeFile(join(folder, 'modules.json'), modulesJson([chunk('main.js', null), ...parts]));

    const modules = await readPlayerModules(folder);
    expect(modules.map(({ id, files }) => [id, files])).toEqual(MODULES.map(({ id }) => [id, [`${id}.core.js`]]));
    expect(modules.filter(({ types, kinds, members }) => [...types, ...kinds, ...members].length === 0)).toEqual([]);
  });
});

describe('a chunk’s name', () => {
  it('says the module’s part it holds, or the package', () => {
    const named = (...moduleIds: string[]): string => chunkName({ moduleIds, name: 'index' });

    expect(named('/repo/packages/core/src/format.ts', part('sparks/src/runtime'))).toBe('sparks.runtime');
    expect(named('/repo/modules/sparks/src/core/colours.ts')).toBe('sparks.core');
    expect(named('/repo/node_modules/nipplejs/dist/index.mjs')).toBe('nipplejs');
    expect(named('/repo/node_modules/@scope/table/dist/index.mjs')).toBe('table');
    expect(named('/repo/packages/core/src/format.ts')).toBe('index');
  });
});
