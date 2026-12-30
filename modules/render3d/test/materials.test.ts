import { assertDefined, fixedId, textureKind } from '@three-studio/core';
import { createMaterial } from '@three-studio/render3d/core';
import { AssetCache } from '@three-studio/runtime';
import { RepeatWrapping, SRGBColorSpace } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubImages } from '../../../packages/runtime/test/assetFixtures';
import { buildMaterial } from '../src/runtime/material';
import { gameRegistries } from './registries';

afterEach(() => {
  vi.restoreAllMocks();
});

const BRICKS = fixedId('asset', 'bricks');

describe('an image a material wears', () => {
  it('keeps the colour space and wrapping of the material built with it, and the rest of its import', async () => {
    const loads = stubImages({ manual: true });
    // Data, clamped: what the asset says, which a base colour map overrides.
    const settings = { ...textureKind.create(), colorSpace: 'linear', wrap: 'clamp', generateMipmaps: false } as const;
    const cache = new AssetCache(gameRegistries(), {
      resolver: { url: () => 'studio-asset://project/bricks.png', settings: () => settings },
      idleBudgetBytes: 0,
    });
    const { material } = buildMaterial({ ...createMaterial(), colorMapId: BRICKS, wrap: 'repeat' }, cache);
    const map = assertDefined(material.map, 'the base colour map');

    assertDefined(loads[0], 'the load').land();
    await new Promise((resolve) => setTimeout(resolve, 0));

    // A material built after the image landed gets these, so one built before
    // it must too: the slot decides colour or data, the material the tiling.
    expect(map).toMatchObject({ colorSpace: SRGBColorSpace, wrapS: RepeatWrapping });
    // What only the asset decides still comes from its settings.
    expect(map.generateMipmaps).toBe(false);
  });
});
