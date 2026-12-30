import {
  assertDefined,
  createEntity,
  createSceneId,
  fixedId,
  noOverrides,
  type AssetId,
  type EnvironmentDef,
  type SceneDoc,
} from '@three-studio/core';
import { Color, Texture } from 'three/webgpu';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { sceneWith } from '../../../../core/test/fixtures';
import { AssetCache } from '../../../src/assets/AssetCache';
import { NULL_ASSET_RESOLVER } from '../../../src/assets/AssetResolver';
import { environment } from '../../../src/EnvironmentBinder';
import { SceneBinder } from '../../../src/SceneBinder';
import { StudioTime } from '../../../src/time/StudioTime';
import type { LoadedScene } from '../../../src/world/scenes';
import { World } from '../../../src/world/World';
import { filesOf, stubImages } from '../../assetFixtures';
import { binderOptions, systemContext } from '../../binders';
import { builtInRegistries } from '../../registries';
import { standInForTheBrowser, takeTheBrowserBack } from '../../worldRig';

/*
 * What is behind a scene, what lights it and its fog: claimed for the document
 * a world draws, and an image of the sky never shown before its pixels are
 * there.
 */

const registries = builtInRegistries();

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);
afterEach(() => {
  vi.restoreAllMocks();
});

/** A binder on this cache, or on a project with no file, gone with the test. */
function binderOn(assets = new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 })): SceneBinder {
  const binder = new SceneBinder(binderOptions(registries, { assets }));
  onTestFinished(() => binder.dispose());
  return binder;
}

describe('the environment', () => {
  it('is written again when another one comes, and by no other sync', () => {
    const cube = createEntity('Cube');
    const day = sceneWith([cube]);
    const binder = binderOn();
    const { scene, slots } = binder.context;
    const behind = (document: SceneDoc) => {
      // Spoiled in place, so that only an environment written again puts it right.
      if (scene.background instanceof Color) scene.background.set('#ff0000');
      binder.sync(document);
      slots.apply();
      return scene.background;
    };

    expect(behind(day)).toEqual(new Color(day.environment.background));
    // An entity edited, in the document whose environment is the same object.
    const edited = { ...day, entities: new Map([[cube.entity.id, { ...cube.entity, name: 'Crate' }]]) };
    expect(behind(edited)).toEqual(new Color('#ff0000'));
    expect(behind({ ...day, environment: { ...day.environment, background: '#000011' } })).toEqual(new Color('#000011'));
  });
});

describe('the environment of the active scene', () => {
  it('is taken and given up with it', async () => {
    const world = await World.play({
      time: new StudioTime(),
      registries,
      assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
      settings: noOverrides(),
    });
    onTestFinished(() => world.dispose());
    const scene = (name: string, own: Partial<EnvironmentDef>): SceneDoc => {
      const document = sceneWith([]);
      return { ...document, id: createSceneId(), name, environment: { ...document.environment, ...own } };
    };
    const loaded = async (document: SceneDoc): Promise<LoadedScene> => {
      const loading = world.loadScene(document);
      await loading.ready;
      return loading;
    };
    const colourOf = (): unknown => {
      world.prepareDraw();
      const { background } = world.scene;
      return background instanceof Color ? `#${background.getHexString()}` : background;
    };
    const day = await loaded(scene('Day', { background: '#88aaff', fogEnabled: true, fogNear: 3 }));
    const night = await loaded(scene('Night', { background: '#000011' }));
    world.setActiveScene(day);
    world.startScene(day);
    expect(colourOf()).toBe('#88aaff');
    expect(world.scene.fog).toMatchObject({ near: 3 });

    world.setActiveScene(night);
    world.startScene(night);
    expect(colourOf()).toBe('#000011');
    expect(world.scene.fog).toBeNull();
  });
});

/*
 * A holder that forgets to give back pins its file for the life of the window:
 * the cache frees nothing something still holds.
 */
describe('the image of a sky', () => {
  it('is given back once its drawing goes, a frame later', async () => {
    stubImages();
    const DUSK = fixedId('asset', 'dusk');
    const assets = new AssetCache(registries, { resolver: filesOf(registries, () => 'http://127.0.0.1/dusk.png'), idleBudgetBytes: 0 });
    const ctx = systemContext(registries, { assets });
    const sky = environment.create(ctx);
    const document = sceneWith([]);
    sky.afterSync?.({ ...document, environment: { ...document.environment, backgroundMode: 'texture', backgroundTexture: DUSK } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(assets.stats.held).toBe(1);

    sky.dispose();
    // The frame in flight may still be sampling it.
    expect(assets.stats.held).toBe(1);
    ctx.arena.flush();

    expect(assets.stats).toEqual({ entries: 0, held: 0, idleBytes: 0 });
  });
});

const SKY_1 = fixedId('asset', 'sky-1');
const SKY_2 = fixedId('asset', 'sky-2');

/** A scene whose sky and whose light are one image. */
function skyScene(assetId: AssetId) {
  const scene = sceneWith([]);
  scene.environment.backgroundMode = 'texture';
  scene.environment.backgroundTexture = assetId;
  scene.environment.environmentMode = 'texture';
  scene.environment.environmentTexture = assetId;
  return scene;
}

/** A binder whose images land when the test says so, and what is drawn of the sky it is asked for. */
function skies() {
  const loads = stubImages({ manual: true });
  const freed: string[] = [];
  let version = 0;
  const cache = new AssetCache(registries, {
    resolver: filesOf(registries, (assetId) => `studio-asset://project/${assetId}.png?v=${version}`),
    idleBudgetBytes: 0,
  });
  const binder = binderOn(cache);
  const { scene, slots } = binder.context;
  /** What is behind the scene and what lights it, as the next frame draws them. */
  const drawn = () => {
    slots.apply();
    return [scene.background, scene.environment];
  };
  return {
    binder,
    loads,
    freed,
    drawn,
    /** The loads those two are drawn from. */
    shown: () =>
      drawn().map((image) => loads.findIndex(({ texture }) => image instanceof Texture && image.source === texture.source)),
    ask: (assetId: AssetId) => binder.sync(skyScene(assetId)),
    /** Lands the image asked `at`, and lets the binder hear of it. */
    land: async (at: number) => {
      const load = assertDefined(loads[at], `the load ${at}`);
      load.texture.addEventListener('dispose', () => freed.push(load.url));
      load.land();
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    reload: (assetId: AssetId) => {
      version += 1;
      cache.invalidate(assetId);
      binder.remountNaming(new Set([assetId]));
    },
    frame: () => {
      binder.beginFrame();
      cache.beginFrame();
    },
    stats: () => cache.stats,
  };
}

describe('a scene lit by what is behind it', () => {
  it('is lit by the image shown there, turned with it', async () => {
    const { binder, land, drawn } = skies();
    const document = skyScene(SKY_1);
    document.environment.environmentMode = 'background';
    document.environment.environmentTexture = null;
    document.environment.rotation = 1;
    binder.sync(document);
    expect(drawn()).toEqual([expect.any(Color), null]);

    await land(0);
    const [behind, light] = drawn();
    expect(behind).toBeInstanceOf(Texture);
    // That very texture, not a copy of it: three prefilters a light again for each.
    expect(light).toBe(behind);
    const { scene } = binder.context;
    expect([scene.backgroundRotation.y, scene.environmentRotation.y]).toEqual([1, 1]);
  });
});

/** The same, a sky up from its first load. */
async function underSky() {
  const sky = skies();
  sky.ask(SKY_1);
  await sky.land(0);
  return sky;
}

/*
 * The sky, and the one rule that makes it appear at all.
 *
 * `HDRLoader` and `EXRLoader` return a texture before they have read a byte,
 * and the placeholder they return is 1x1. three tests an equirectangular
 * texture for readiness with `image.height > 0` — `CubeMapNode` before turning
 * it into a cubemap for the background, `PMREMNode` before prefiltering it for
 * the lighting — so 1x1 reads as ready. Both then build from one pixel and
 * cache the result against the texture object, and neither cache is keyed on
 * anything that moves when the real pixels land. The sky is black for good.
 *
 * So the binder must not hand over a texture that is not ready. That is the
 * rule below; the two caches are three's and cannot be asserted from here.
 */
describe('an equirectangular image that is still decoding', () => {
  it('leaves the background on its colour until the pixels have landed', async () => {
    const { ask, land, drawn, shown } = skies();
    ask(SKY_1);
    // Not the texture: handing it over now is what poisons three's caches with
    // a one-pixel image, and no later update takes that back.
    expect(drawn()).toEqual([expect.any(Color), null]);

    await land(0);
    expect(shown()).toEqual([0, 0]);
  });

  it('keeps showing the old sky while the next one decodes', async () => {
    const { ask, land, shown } = await underSky();

    // Switching to an image that has not arrived must not flash the clear
    // colour — the sky that is up stays up until there is one to replace it.
    ask(SKY_2);
    expect(shown()).toEqual([0, 0]);
    await land(1);
    expect(shown()).toEqual([1, 1]);
  });

  it('keeps showing the old sky when the next one cannot be read, and asks for it again when its file changes', async () => {
    const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { ask, loads, land, reload, shown, frame, stats } = await underSky();
    ask(SKY_2);
    assertDefined(loads[1], 'the load').fail();
    await new Promise((resolve) => setTimeout(resolve, 0));
    // An empty image in its place would be a black sky, and a black light.
    expect(shown()).toEqual([0, 0]);
    expect(said).toHaveBeenCalledTimes(1);

    reload(SKY_2);
    await land(2);
    expect(shown()).toEqual([2, 2]);
    frame();
    expect(stats()).toMatchObject({ entries: 1, held: 1 });
  });
});

/*
 * A sky is no component, so mounting again what names an asset did not reach
 * it: replaced on disk, or given other settings, it stayed as it was until its
 * scene was opened again, while every mesh around it changed.
 */
describe('a sky whose image is loaded again', () => {
  it('keeps the one that is up until the new one has landed, then gives it back', async () => {
    const { loads, freed, land, reload, shown, frame, stats } = await underSky();
    expect(shown()).toEqual([0, 0]);

    reload(SKY_1);
    expect(loads).toHaveLength(2);
    frame();
    expect(shown()).toEqual([0, 0]);
    expect(freed).toEqual([]);

    await land(1);
    expect(shown()).toEqual([1, 1]);
    frame();
    expect(freed).toEqual([loads[0]?.url]);
    // One hold for the two of them, as at the first load.
    expect(stats()).toMatchObject({ entries: 1, held: 1 });
  });

  it('shows the last one asked, whichever lands first', async () => {
    const { loads, freed, land, reload, shown, frame, stats } = await underSky();
    reload(SKY_1);
    reload(SKY_1);

    await land(2);
    await land(1);
    expect(shown()).toEqual([2, 2]);
    frame();
    expect(freed.sort()).toEqual([loads[0]?.url, loads[1]?.url]);
    expect(stats()).toMatchObject({ entries: 1, held: 1 });
  });

  it('is left as it is by another asset’s reload', async () => {
    const { loads, reload, drawn } = await underSky();
    const [background, environment] = drawn();
    reload(SKY_2);
    expect(loads).toHaveLength(1);
    // Those very textures, not copies of them: three prefilters a light again for each.
    const [behind, light] = drawn();
    expect(behind).toBe(background);
    expect(light).toBe(environment);
  });

  it('gives back every load, one under way included, when the binder goes', async () => {
    const { binder, loads, freed, land, reload, frame, stats } = await underSky();
    reload(SKY_1);
    reload(SKY_1);
    binder.dispose();

    await land(1);
    await land(2);
    frame();
    expect(freed.sort()).toEqual(loads.map(({ url }) => url));
    expect(stats()).toEqual({ entries: 0, held: 0, idleBytes: 0 });
  });
});
