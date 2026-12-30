import { fixedId } from '@three-studio/core';
import { Color, Texture } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sceneWith } from '../../../../core/test/fixtures';
import { stubImages } from '../../../../runtime/test/assetFixtures';
import { behind, watchCaptures } from '../../../../runtime/test/features/environment/behind';
import { rendererInNode } from '../../../../runtime/test/render/rendererInNode';
import { assetEntry, drawnTwice, editViewOf } from '../../editRig';
import { builtInRegistries } from '../../registries';
import { assetsHost, testServices } from '../../services';

/* What is drawn of an environment that changes, which no entity holds and no component names. */

const registries = builtInRegistries();
const SKY = fixedId('asset', 'sky');
const sky = assetEntry(registries, SKY, 'texture', 'assets/sky.png', 'd1');

afterEach(() => {
  vi.restoreAllMocks();
});

const urlOf = (path: string, hash: string): string => `studio-asset://project/${path}?v=${hash}`;

describe('the environment of the scene in the edit view', () => {
  it('is drawn as it is edited', async () => {
    const services = testServices({ registries });
    services.documents.load(sceneWith([]));
    const { projection, follow } = editViewOf(registries, services);
    await follow();
    const drawn = () => {
      projection.world.prepareDraw();
      return projection.scene.background;
    };
    expect(drawn()).not.toMatchObject(new Color('#102030'));

    services.documents.mutate('Edit Background', (draft) => {
      draft.environment.background = '#102030';
    });
    await follow();
    expect(drawn()).toMatchObject(new Color('#102030'));
  });
});

describe('the image of a sky', () => {
  it('is drawn once the window learns of it, the scene shown before its assets were listed', async () => {
    const loads = stubImages();
    const services = testServices({ registries, host: assetsHost(() => ({ assets: [sky] })).bridge });
    const scene = sceneWith([]);
    scene.environment = { ...scene.environment, backgroundMode: 'texture', backgroundTexture: SKY };
    services.documents.load(scene);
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
    const scene = sceneWith([]);
    scene.environment = { ...scene.environment, backgroundMode: 'texture', backgroundTexture: SKY, environmentMode: 'background' };
    const { edit, game, frame } = await drawnTwice(registries, services, scene, rendererInNode());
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
