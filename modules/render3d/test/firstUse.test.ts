import { assertDefined, fixedId, type AssetId } from '@three-studio/core';
import { createLightEntity } from '@three-studio/render3d/core';
import type { World } from '@three-studio/runtime';
import { Mesh, RectAreaLight, RectAreaLightNode } from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { filesOf, stubImages } from '../../../packages/runtime/test/assetFixtures';
import { serveModels, stubModels } from './modelFiles';

/*
 * What a game loads once something of it needs it, and not before: the tables
 * three shades an area light with, and the reader of each format of model. They
 * weigh more than the rest of the module, and most games need one of them or none.
 *
 * Each test runs on a page that has loaded nothing yet: what is asked for once
 * is asked for once by the page, whatever it draws.
 */

beforeEach(() => {
  vi.resetModules();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** What is heard once every promise under way has settled. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the tables an area light is shaded with', () => {
  /** A page whose tables come, or do not, when the test says, and the worlds it opens. */
  async function page() {
    const asked: { land(): void; fail(): void }[] = [];
    vi.doMock('three/addons/lights/RectAreaLightTexturesLib.js', (importOriginal: () => Promise<object>) => {
      return new Promise((resolve, reject) => {
        asked.push({ land: () => resolve(importOriginal()), fail: () => reject(new Error('offline')) });
      });
    });
    const { standInForTheBrowser, takeTheBrowserBack, worldRigOn } = await import('../../../packages/runtime/test/worldRig');
    const { gameRegistries } = await import('./registries');
    standInForTheBrowser();
    onTestFinished(takeTheBrowserBack);
    return { asked, open: worldRigOn(gameRegistries()), given: vi.spyOn(RectAreaLightNode, 'setLTC') };
  }

  /** Whether each area light of the world is drawn, in the order they are met. */
  function lit(world: World): boolean[] {
    const drawn: boolean[] = [];
    world.scene.traverse((object) => {
      if (object instanceof RectAreaLight) drawn.push(object.visible);
    });
    return drawn;
  }

  it('are asked for by no scene without one, and waited for by the first with one', async () => {
    const { asked, open, given } = await page();
    await open([createLightEntity('directional')]);
    expect(asked).toEqual([]);

    let ready = false;
    const opening = open([createLightEntity('rectArea'), createLightEntity('rectArea')]).then((rig) => {
      ready = true;
      return rig;
    });
    await settled();
    expect([asked.length, ready]).toEqual([1, false]);

    assertDefined(asked[0], 'the tables').land();
    expect(lit((await opening).world)).toEqual([true, true]);
    expect(given).toHaveBeenCalledOnce();
  });

  it('light what was spawned once they land, in every world of the page, and at once from then on', async () => {
    const { asked, open, given } = await page();
    const [one, other] = [await open([]), await open([])];
    const spawned = [one, one, other].map(({ world }) => ({ world, id: world.spawn(createLightEntity('rectArea')) }));
    for (const { world } of [one, other]) world.frame(1 / 60);
    await settled();
    // No frame waits: the light is there, where its entity is, and lights nothing yet.
    expect([lit(one.world), lit(other.world), asked.length]).toEqual([[false, false], [false], 1]);

    const { world, id } = assertDefined(spawned[0], 'the first');
    world.destroy(assertDefined(id, 'its entity'));
    world.frame(1 / 60);
    assertDefined(asked[0], 'the tables').land();
    await vi.waitFor(() => expect([lit(one.world), lit(other.world)]).toEqual([[true], [true]]));

    one.world.spawn(createLightEntity('rectArea'));
    one.world.frame(1 / 60);
    expect(lit(one.world)).toEqual([true, true]);
    expect([asked.length, given.mock.calls.length]).toEqual([1, 1]);
  });

  it('are said once when they do not come, and asked for again by the next light', async () => {
    const { asked, open } = await page();
    const said = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const opening = open([createLightEntity('rectArea'), createLightEntity('rectArea')]);
    await settled();
    assertDefined(asked[0], 'the tables').fail();
    const { world } = await opening;
    expect(lit(world)).toEqual([false, false]);
    expect(said.mock.calls.map(([line]) => line)).toEqual(['[render3d] could not load what an area light is shaded with: it lights nothing.']);

    world.spawn(createLightEntity('rectArea'));
    world.frame(1 / 60);
    await settled();
    expect(asked).toHaveLength(2);
    assertDefined(asked[1], 'the tables asked for again').land();
    await vi.waitFor(() => expect(lit(world)).toEqual([false, false, true]));
  });
});

describe('the reader of a model’s format', () => {
  const CRATE = fixedId('asset', 'crate.gltf');
  const BARREL = fixedId('asset', 'barrel.gltf');
  const STATUE = fixedId('asset', 'statue.fbx');

  it('is asked for at the first file of it, and again only if it did not come', async () => {
    const asked: string[] = [];
    for (const format of ['gltf', 'fbx', 'obj']) {
      vi.doMock(`../src/runtime/readers/${format}`, (importOriginal: () => Promise<object>) => {
        asked.push(format);
        if (asked.length === 1) throw new Error('offline');
        return importOriginal();
      });
    }
    const said = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    stubImages();
    const server = await serveModels();
    const { AssetCache } = await import('@three-studio/runtime');
    const { holdModel } = await import('@three-studio/render3d/runtime');
    const { gameRegistries } = await import('./registries');
    const registries = gameRegistries();
    const cache = new AssetCache(registries, { resolver: filesOf(registries, (id) => server.url(id)), idleBudgetBytes: 0 });
    const drawn = async (assetId: AssetId): Promise<boolean> => (await holdModel(cache, assetId, null).object) !== null;
    expect(asked).toEqual([]);

    // It does not come: the model is said and forgotten, as one whose file is not there …
    expect(await drawn(CRATE)).toBe(false);
    expect(said.mock.calls.map(([line]) => line)).toEqual(['[assets] could not load crate.gltf']);
    // … until the next hold, which asks for both again. Every other file of the format is read by the one that came.
    for (const model of [CRATE, BARREL]) expect(await drawn(model)).toBe(true);
    expect(asked).toEqual(['gltf', 'gltf']);

    stubModels(() => [new Mesh()]);
    expect(await drawn(STATUE)).toBe(true);
    expect(asked).toEqual(['gltf', 'gltf', 'fbx']);
  });
});
