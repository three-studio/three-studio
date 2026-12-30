import { fixedId } from '@three-studio/core';
import { Color, Texture } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assetEntry, drawnTwice, editViewOf } from '../../../packages/editor/test/editRig';
import { assetsHost, testServices } from '../../../packages/editor/test/services';
import { stubImages } from '../../../packages/runtime/test/assetFixtures';
import { rendererInNode } from '../../../packages/runtime/test/render/rendererInNode';
import { behind, watchCaptures } from './behind';
import { skySource, under } from './scenes';
import { windowRegistries } from './windowRegistries';

/* What a window draws of a sky whose image arrives, or changes on disk, after it was asked for. */

const registries = windowRegistries();
const SKY = fixedId('asset', 'sky');
const image = { ...skySource('image'), assetId: SKY };
const sky = assetEntry(registries, SKY, 'texture', 'assets/sky.png', 'd1');

afterEach(() => {
  vi.restoreAllMocks();
});

const urlOf = (path: string, hash: string): string => `studio-asset://project/${path}?v=${hash}`;

describe('the image of a sky', () => {
  it('is drawn once the window learns of it, the scene shown before its assets were listed', async () => {
    const loads = stubImages();
    const services = testServices({ registries, host: assetsHost(() => ({ assets: [sky] })).bridge });
    services.documents.load(under({ sky: image }));
    const { projection, follow } = editViewOf(registries, services);
    const drawn = async () => {
      await follow();
      await new Promise((resolve) => setTimeout(resolve, 0));
      projection.world.prepareDraw();
      return behind(projection.scene);
    };
    expect(await drawn()).toBeInstanceOf(Color);

    await services.assets.refresh();

    expect(await drawn()).toBeInstanceOf(Texture);
    expect(loads.map(({ url }) => url)).toEqual([urlOf(sky.path, 'd1')]);
  });

  it('changed on disk, is loaded again once, for the sky and the light it casts, in the edit view and in the game', async () => {
    const loads = stubImages();
    const captured = watchCaptures(behind);
    const fileOf = (image: unknown) => loads.find(({ texture }) => image instanceof Texture && image.source === texture.source)?.url;
    const host = assetsHost(() => ({ assets: [sky] }));
    const services = testServices({ registries, host: host.bridge });
    await services.assets.refresh();
    const { edit, game, frame } = await drawnTwice(registries, services, under({ sky: image, light: {} }), rendererInNode());
    const drawn = () => [behind(edit), behind(game), captured.at(-1)].map(fileOf);
    await frame();
    const before = urlOf(sky.path, 'd1');
    expect(drawn()).toEqual([before, before, before]);
    expect(game.environment).toBe(edit.environment);

    host.tell({ entries: [{ ...sky, hash: 'd2', modifiedAt: 2 }], reloaded: [SKY] });
    for (let more = 0; more < 4; more += 1) await frame();

    const after = urlOf(sky.path, 'd2');
    expect(drawn()).toEqual([after, after, after]);
    // Captured once for both views, of each file.
    expect(captured).toHaveLength(2);
    // Loaded once for both views, and the file it was let go of by both.
    expect(loads.map(({ url }) => url)).toEqual([before, after]);
    expect(services.project.cache.stats.entries).toBe(1);
  });
});
