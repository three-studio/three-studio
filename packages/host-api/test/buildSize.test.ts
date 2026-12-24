import { activateCore, createCoreRegistries } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { buildSizeTable } from '../src/index';

/*
 * What a build weighs, as the editor's toast and the command line both show it.
 */

describe('the size of a build', () => {
  const registries = createCoreRegistries();
  activateCore(registries);

  it('is a row a kind that weighs something, the largest first, each figure under the other', () => {
    const size = { total: 6_204_321, player: 5_900_000, scenes: 4_321, assets: { script: 0, texture: 300_000 } };

    expect(buildSizeTable(registries.assetKinds, size).split('\n')).toEqual([
      'Player    5.9 MB',
      'Textures  300 kB',
      'Scenes    4.3 kB',
      '----------------',
      'Total     6.2 MB',
    ]);
  });
});
