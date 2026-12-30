import { readSettings } from '@three-studio/core';
import { render3dBatching, render3dShadowMapSize } from '@three-studio/render3d/core';
import { describe, expect, it } from 'vitest';
import { gameRegistries } from './registries';

/* What a project says of its shadows and its batches, as its file keeps it. */

describe('the settings of what draws', () => {
  it('are read under their module’s name', () => {
    const saved = { 'render3d.shadowMapSize': '4096', 'render3d.batching': false };
    const { values, refused } = readSettings(gameRegistries(), 'project', saved, ['settings']);

    expect(refused).toEqual([]);
    expect([values.get(render3dShadowMapSize), values.get(render3dBatching)]).toEqual(['4096', false]);
  });
});
