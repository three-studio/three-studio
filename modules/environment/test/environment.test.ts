import { assertDefined, createEntity, fixedId, type AssetId, type AssetSettings, type EntityTemplate } from '@three-studio/core';
import { AssetCache, imageLoader, NULL_ASSET_RESOLVER, SceneBinder } from '@three-studio/runtime';
import {
  Color,
  Fog,
  FogExp2,
  LinearMipmapLinearFilter,
  LinearSRGBColorSpace,
  Mesh,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
  type Renderer,
} from 'three/webgpu';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import { filesOf, serveSkies, stubImages } from '../../../packages/runtime/test/assetFixtures';
import { binderOptions } from '../../../packages/runtime/test/binders';
import { rendererInNode } from '../../../packages/runtime/test/render/rendererInNode';
import { standInForTheBrowser, takeTheBrowserBack } from '../../../packages/runtime/test/worldRig';
import { behind, domeIn, watchCaptures } from './behind';
import { gameRegistries } from './registries';
import { falloff, lightSource, skySource, surrounding, under, type Around } from './scenes';

/*
 * What is behind a scene, what lights it and its fog, as the components of an
 * entity write them, and an image never shown before its pixels are there.
 */

const registries = gameRegistries();

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A binder on this cache, or on a project with no file, gone with the test. */
function binderOn(
  assets = new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
  renderer: Renderer | null = null,
): SceneBinder {
  const binder = new SceneBinder(binderOptions(registries, { assets, renderer }));
  onTestFinished(() => binder.dispose());
  return binder;
}

/** What the next frame of a scene draws, as each is asked. */
function drawing(assets?: AssetCache, renderer: Renderer | null = null) {
  const binder = binderOn(assets, renderer);
  const { scene, slots } = binder.context;
  return {
    binder,
    scene,
    drawn: (around: Around) => {
      binder.beginFrame();
      binder.sync(under(around));
      slots.apply();
      binder.prepareDraw();
      return scene;
    },
  };
}

describe('a sky', () => {
  it('is written again when it is edited, in the colour it has, and by the edit of nothing else', () => {
    const sky = { ...skySource('color'), color: '#88aaff' };
    const cube = createEntity('Cube');
    const day = surrounding('Day', { sky });
    const binder = binderOn();
    const { scene, slots } = binder.context;
    const drawnBehind = (templates: readonly EntityTemplate[]) => {
      // Spoiled in place, so that only a sky written again puts it right.
      if (scene.background instanceof Color) scene.background.set('#ff0000');
      binder.sync(sceneWith(templates));
      slots.apply();
      return scene.background;
    };

    const first = drawnBehind([day, cube]);
    expect(first).toEqual(new Color('#88aaff'));
    expect(drawnBehind([day, { ...cube, entity: { ...cube.entity, name: 'Crate' } }])).toEqual(new Color('#ff0000'));
    const [component] = surrounding('Night', { sky: { ...sky, color: '#000011' } }).components;
    expect(drawnBehind([{ ...day, components: [assertDefined(component, 'its sky')] }, cube])).toEqual(new Color('#000011'));
    // three builds every material again for another.
    expect(scene.background).toBe(first);
  });

  it('writes each of its settings on what draws it, whatever its source, and goes back to any', async () => {
    stubImages();
    const files = filesOf(registries, () => 'http://127.0.0.1/dusk.png');
    const { drawn, scene } = drawing(new AssetCache(registries, { resolver: files, idleBudgetBytes: 0 }));
    const DUSK = fixedId('asset', 'dusk');
    const hour = {
      ...skySource('procedural'),
      elevation: Math.PI / 2,
      azimuth: 0,
      turbidity: 3,
      rayleigh: 2,
      mieCoefficient: 0.01,
      mieDirectionalG: 0.7,
      sunDisc: false,
      cloudCoverage: 0.1,
      cloudDensity: 0.2,
      cloudScale: 0.0003,
      cloudElevation: 0.6,
      cloudSpeed: 0.0002,
    };
    const asked = {
      turbidity: { value: 3 },
      rayleigh: { value: 2 },
      mieCoefficient: { value: 0.01 },
      mieDirectionalG: { value: 0.7 },
      showSunDisc: { value: 0 },
      cloudCoverage: { value: 0.1 },
      cloudDensity: { value: 0.2 },
      cloudScale: { value: 0.0003 },
      cloudElevation: { value: 0.6 },
      cloudSpeed: { value: 0.0002 },
    };

    expect(behind(drawn({ sky: hour }))).toMatchObject(asked);
    expect(behind(drawn({ sky: { ...skySource('color'), color: '#123456' } }))).toEqual(new Color('#123456'));

    const image = { ...skySource('image'), assetId: DUSK, rotation: 1 };
    drawn({ sky: image });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(behind(drawn({ sky: image }))).toBeInstanceOf(Texture);
    expect(domeIn(scene).rotation.y).toBe(1);

    expect(behind(drawn({ sky: hour }))).toMatchObject(asked);
    expect(scene.children.filter((child) => child instanceof Mesh && child.renderOrder < 0)).toHaveLength(1);
    // Gone, a neutral grey is left.
    expect(behind(drawn({}))).toEqual(new Color('#2b2f33'));
  });

  it('is seen as bright as it is told, both ways it is drawn', async () => {
    stubImages();
    const files = filesOf(registries, () => 'http://127.0.0.1/dusk.png');
    const { drawn, scene } = drawing(new AssetCache(registries, { resolver: files, idleBudgetBytes: 0 }));

    for (const source of [skySource('procedural'), { ...skySource('image'), assetId: fixedId('asset', 'dusk') }]) {
      drawn({ sky: source });
      await new Promise((resolve) => setTimeout(resolve, 0));
      drawn({ sky: { ...source, intensity: 3 } });
      const { colorNode, version } = domeIn(scene).material;
      const values: unknown[] = [];
      colorNode?.traverse((node) => 'value' in node && values.push(node.value));
      expect(values, source.kind).toContain(3);
      // A slider writes a number, and no program is built again for it.
      drawn({ sky: { ...source, intensity: 2 } });
      expect(domeIn(scene).material.version).toBe(version);
    }
  });

  it('gives back what drew it once it is gone, and the frame it was in is over', async () => {
    stubImages();
    const files = filesOf(registries, () => 'http://127.0.0.1/dusk.png');
    const { drawn, scene } = drawing(new AssetCache(registries, { resolver: files, idleBudgetBytes: 0 }));

    for (const source of [skySource('procedural'), { ...skySource('image'), assetId: fixedId('asset', 'dusk') }]) {
      drawn({ sky: source });
      await new Promise((resolve) => setTimeout(resolve, 0));
      drawn({ sky: source });
      const { geometry, material } = domeIn(scene);
      const freed: string[] = [];
      geometry.addEventListener('dispose', () => freed.push('geometry'));
      material.addEventListener('dispose', () => freed.push('material'));
      drawn({});
      expect(freed, source.kind).toEqual([]);
      drawn({});
      expect(freed, source.kind).toEqual(['geometry', 'material']);
    }
  });
});

describe('an environment light', () => {
  it('writes its settings, whatever its source, and goes back to either', async () => {
    stubImages();
    const files = filesOf(registries, () => 'http://127.0.0.1/dusk.png');
    const { drawn, scene } = drawing(new AssetCache(registries, { resolver: files, idleBudgetBytes: 0 }), rendererInNode());
    const captured = watchCaptures(behind);
    const sky = { ...skySource('color'), color: '#88aaff' };
    const own = { source: { ...lightSource('image'), assetId: fixedId('asset', 'dusk'), rotation: 1 }, intensity: 0.5 };
    const lit = ({ environmentIntensity, environmentRotation }: ReturnType<typeof drawn>) => [environmentIntensity, environmentRotation.y];

    expect(drawn({ sky }).environment).toBeNull();
    expect(lit(drawn({ sky, light: { intensity: 2 } }))).toEqual([2, 0]);
    const bySky = scene.environment;
    expect(captured).toEqual([new Color('#88aaff')]);

    drawn({ sky, light: own });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(lit(drawn({ sky, light: own }))).toEqual([0.5, 1]);
    expect(captured).toEqual([new Color('#88aaff'), expect.any(Texture)]);
    expect(scene.environment).not.toBe(bySky);

    expect(lit(drawn({ sky, light: {} }))).toEqual([1, 0]);
    expect(scene.environment).toBe(bySky);
    // It is the sky's, and there is none; then there is no light.
    expect(drawn({ light: {} }).environment).toBeNull();
    expect(drawn({ sky, light: {} }).environment).not.toBeNull();
    expect(drawn({ sky }).environment).toBeNull();
  });
});

describe('a fog', () => {
  it('writes its settings in place, and is another only for another falloff', () => {
    const { drawn } = drawing();
    const near = drawn({ fog: { color: '#112233', falloff: { ...falloff('linear'), near: 3, far: 9 } } }).fog;
    expect(near).toBeInstanceOf(Fog);
    expect(near).toMatchObject({ color: new Color('#112233'), near: 3, far: 9 });
    const further = drawn({ fog: { color: '#445566', falloff: { ...falloff('linear'), near: 4, far: 90 } } }).fog;
    // three builds every material again for another.
    expect(further).toBe(near);
    expect(further).toMatchObject({ color: new Color('#445566'), near: 4, far: 90 });

    const thick = drawn({ fog: { color: '#445566', falloff: { ...falloff('exponential'), density: 0.1 } } }).fog;
    expect(thick).toBeInstanceOf(FogExp2);
    expect(thick).toMatchObject({ color: new Color('#445566'), density: 0.1 });
    expect(drawn({ fog: { color: '#445566', falloff: { ...falloff('linear'), near: 4 } } }).fog).toMatchObject({ near: 4, far: 400 });
    expect(drawn({}).fog).toBeNull();
  });
});

/*
 * A holder that forgets to give back pins its file for the life of the window:
 * the cache frees nothing something still holds.
 */
describe('the image of a sky', () => {
  it.each([
    ['a PNG, in colours', 'png', SRGBColorSpace, 'linear'],
    ['a Radiance file, in light', 'hdr', LinearSRGBColorSpace, 'srgb'],
  ] as const)('is read all around and from afar, %s, whatever it was imported as', async (_name, extension, colorSpace, imported) => {
    if (extension === 'png') stubImages();
    else serveSkies();
    const { url, settings } = filesOf(registries, () => `http://127.0.0.1/dusk.${extension}`);
    const importedOtherwise = (assetId: AssetId): AssetSettings | null => {
      const its = settings(assetId);
      return its?.kind === 'texture' ? { ...its, colorSpace: imported, wrap: 'clamp', generateMipmaps: false } : its;
    };
    const assets = new AssetCache(registries, { resolver: { url, settings: importedOtherwise }, idleBudgetBytes: 0 });
    const binder = binderOn(assets);
    binder.sync(skyScene(SKY_1));
    await assets.hold(imageLoader, SKY_1).value;
    await new Promise((resolve) => setTimeout(resolve, 0));
    binder.context.slots.apply();
    expect(behind(binder.context.scene)).toMatchObject({
      colorSpace,
      wrapS: RepeatWrapping,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
    });
  });

  it('is given back once nothing names it, a frame later', async () => {
    stubImages();
    const DUSK = fixedId('asset', 'dusk');
    const assets = new AssetCache(registries, { resolver: filesOf(registries, () => 'http://127.0.0.1/dusk.png'), idleBudgetBytes: 0 });
    const binder = binderOn(assets);
    const asked = async (around: Around) => {
      binder.sync(under(around));
      await new Promise((resolve) => setTimeout(resolve, 0));
      return assets.stats.held;
    };
    const image = { ...skySource('image'), assetId: DUSK };
    // Left for a colour, then with the sky itself.
    for (const after of [{ sky: skySource('color') }, {}]) {
      expect(await asked({ sky: image })).toBe(1);
      // The frame in flight may still be sampling it.
      expect(await asked(after)).toBe(1);
      binder.beginFrame();
      expect(assets.stats).toEqual({ entries: 0, held: 0, idleBytes: 0 });
    }
  });
});

const SKY_1 = fixedId('asset', 'sky-1');
const SKY_2 = fixedId('asset', 'sky-2');

/** A scene whose sky and whose light are each of one image. */
const skyScene = (assetId: AssetId) =>
  under({ sky: { ...skySource('image'), assetId }, light: { source: { ...lightSource('image'), assetId } } });

/** A binder whose images land when the test says so, and what is drawn of the sky it is asked for. */
function skies() {
  const loads = stubImages({ manual: true });
  const freed: string[] = [];
  let version = 0;
  const cache = new AssetCache(registries, {
    resolver: filesOf(registries, (assetId) => `studio-asset://project/${assetId}.png?v=${version}`),
    idleBudgetBytes: 0,
  });
  const binder = binderOn(cache, rendererInNode());
  const { scene, slots } = binder.context;
  // A light is captured again after a while: a second passes at each look.
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => (now += 1000));
  const captured = watchCaptures(behind);
  /** What is behind the scene, and what the light on it was last captured from, as the next frame draws them. */
  const drawn = () => {
    slots.apply();
    binder.prepareDraw();
    return [behind(scene), scene.environment && captured.at(-1)];
  };
  return {
    binder,
    loads,
    freed,
    captured,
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
      binder.reloadNaming(new Set([assetId]));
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
    binder.sync(under({ sky: { ...skySource('image'), assetId: SKY_1, rotation: 1 }, light: {} }));
    // By nothing, until there is an image.
    expect(drawn()).toEqual([expect.any(Color), null]);

    await land(0);
    const [shown, light] = drawn();
    expect(shown).toBeInstanceOf(Texture);
    // That very texture, sent to the GPU once.
    expect(light).toBe(shown);
    const { scene } = binder.context;
    expect([domeIn(scene).rotation.y, scene.environmentRotation.y]).toEqual([1, 1]);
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
 * `HDRLoader` and `EXRLoader` return a texture before they have read a byte, and
 * the placeholder they return is of one pixel: shown then, it is a black sky, and
 * the light captured from it stays black once the real pixels have landed.
 */
describe('an equirectangular image that is still decoding', () => {
  it('leaves a grey behind the scene until the pixels have landed', async () => {
    const { ask, land, drawn, shown } = skies();
    ask(SKY_1);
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
    expect(stats()).toMatchObject({ entries: 1, held: 2 });
  });
});

/*
 * Mounted again, as whatever names an asset loaded again is, a sky showed the
 * grey of none for the time of a load, and its scene went dark with it.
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
    // One load for the two of them, as at first.
    expect(stats()).toMatchObject({ entries: 1, held: 2 });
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
    expect(stats()).toMatchObject({ entries: 1, held: 2 });
  });

  it('is left as it is by another asset’s reload', async () => {
    const { captured, loads, reload, drawn } = await underSky();
    const [background, light] = drawn();
    const { length } = captured;
    reload(SKY_2);
    expect(loads).toHaveLength(1);
    expect(drawn()).toEqual([background, light]);
    expect(captured).toHaveLength(length);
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
