import { activateCore, createCoreRegistries } from '@three-studio/core';
import { buildReport } from '@three-studio/project-build/host-api';
import { describe, expect, it } from 'vitest';

/*
 * What a build weighs and carries, as the editor's toast and the command line
 * both show it.
 */

describe('the report of a build', () => {
  const registries = createCoreRegistries();
  activateCore(registries);

  const size = { total: 6_204_321, player: 5_900_000, scenes: 4_321, assets: { prefab: 0, texture: 300_000 } };

  it('is a row a kind that weighs something, the largest first, each figure under the other', () => {
    expect(buildReport(registries.assetKinds, { size, modules: [] }).split('\n')).toEqual([
      'Player    5.9 MB',
      'Textures  300 kB',
      'Scenes    4.3 kB',
      '----------------',
      'Total     6.2 MB',
    ]);
  });

  it('then says of each module of the player it carries what asked for it', () => {
    const modules = [
      { id: 'trails', because: 'sparks needs it' },
      { id: 'ink', because: 'a scene or a prefab holds an ink' },
    ];

    expect(buildReport(registries.assetKinds, { size, modules }).split('\n').slice(-4)).toEqual([
      'Total     6.2 MB',
      '',
      'trails  sparks needs it',
      'ink     a scene or a prefab holds an ink',
    ]);
  });
});
