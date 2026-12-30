import { fixedId, noOverrides, type EnvironmentDef, type SceneDoc } from '@three-studio/core';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { Color, PerspectiveCamera, Scene, Texture } from 'three/webgpu';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { sceneWith } from '../../../../core/test/fixtures';
import { AssetCache } from '../../../src/assets/AssetCache';
import { imageLoader } from '../../../src/assets/imageLoader';
import { Radiance, type LightSource } from '../../../src/environment/radiance';
import { StudioTime } from '../../../src/time/StudioTime';
import { World } from '../../../src/world/World';
import { filesOf, serveSkies } from '../../assetFixtures';
import { systemContext } from '../../binders';
import { builtInRegistries } from '../../registries';
import { countingRenderer } from '../../render/rendererInNode';
import { standInForTheBrowser, takeTheBrowserBack } from '../../worldRig';
import { behind, watchCaptures } from './behind';

/*
 * The light a sky casts: captured once for all that show the same, as seldom as
 * a changing one can be, and off the GPU with the last of them. On three's own
 * renderer, over a GPU that counts.
 */

const registries = builtInRegistries();

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A capture on the GPU: its six faces and their blurs, and no depth buffer beside. */
const captureOf = (face: number) => ({ width: 3 * Math.max(face, 112), height: 4 * face, levels: 1 });

/** The page's clock, which the test moves. */
function clock() {
  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  return { pass: (milliseconds: number) => (now += milliseconds) };
}

const SKY = fixedId('asset', 'sky');

/** A window: one renderer and one cache, whose every image is a sky of two pixels, and the worlds it draws. */
async function openWindow() {
  serveSkies();
  const { renderer, gpu } = await countingRenderer();
  const assets = new AssetCache(registries, {
    resolver: filesOf(registries, (assetId) => `studio-asset://project/${assetId}.hdr`),
    idleBudgetBytes: 0,
  });
  const camera = new PerspectiveCamera();
  const time = new StudioTime();
  const under = (environment: Partial<EnvironmentDef>): SceneDoc => {
    const scene = sceneWith([]);
    return { ...scene, environment: { ...scene.environment, ...environment } };
  };
  const drawing = (world: World) => {
    onTestFinished(() => world.dispose());
    return {
      world,
      /** Draws it, under another environment when given one. */
      draw: (environment?: Partial<EnvironmentDef>): void => {
        if (environment !== undefined) world.binder.sync(under(environment));
        world.prepareDraw();
        renderer.render(world.scene, camera);
      },
    };
  };
  const options = (environment: Partial<EnvironmentDef>) => ({ registries, assets, renderer, time, settings: noOverrides(), document: under(environment) });
  return {
    gpu,
    /** What the GPU holds, but for what three draws into, as wide as the canvas there is not. */
    held: () => [...gpu.copies].filter(({ width }) => width > 1),
    /** Lets the image land for whoever asked for it before. */
    landed: async () => {
      const image = assets.hold(imageLoader, SKY);
      await image.value;
      await new Promise((resolve) => setTimeout(resolve, 0));
      image.dispose();
    },
    edit: (environment: Partial<EnvironmentDef>) => drawing(World.edit(options(environment))),
    play: async (environment: Partial<EnvironmentDef>) => drawing(await World.play(options(environment))),
  };
}

const sky = (own: Partial<EnvironmentDef['sky']> = {}): Partial<EnvironmentDef> => ({
  backgroundMode: 'sky',
  environmentMode: 'background',
  sky: { ...sceneWith([]).environment.sky, ...own },
});

describe('the light of a sky', () => {
  it('is captured once for the edit view and the game, and leaves the GPU with the last of the two', async () => {
    const captured = watchCaptures(behind);
    const { held, edit, play } = await openWindow();
    const editView = edit(sky());
    editView.draw();
    const game = await play(sky());
    game.draw();

    expect(captured).toEqual([expect.any(SkyMesh)]);
    expect(game.world.scene.environment).toBe(editView.world.scene.environment);
    expect(held()).toEqual([captureOf(256)]);

    editView.world.dispose();
    game.draw();
    expect(held()).toHaveLength(1);
    game.world.dispose();
    expect(held()).toEqual([]);
  });

  it('follows one that changes at every frame four times a second, into one texture, up to where it stops', async () => {
    const { pass } = clock();
    const captured = watchCaptures((scene) => {
      const mesh = behind(scene);
      return mesh instanceof SkyMesh ? mesh.turbidity.value : null;
    });
    const { held, edit } = await openWindow();
    const { world, draw } = edit(sky({ turbidity: 0 }));
    draw();
    const { environment } = world.scene;
    pass(1000);

    for (let frame = 1; frame <= 60; frame += 1) {
      pass(1000 / 60);
      draw(sky({ turbidity: frame / 10 }));
      // What is seen follows at once.
      expect(behind(world.scene)).toMatchObject({ turbidity: { value: frame / 10 } });
    }
    for (let frame = 0; frame < 60; frame += 1) {
      pass(1000 / 60);
      draw();
    }

    expect(captured[0]).toBe(0);
    expect(captured.slice(1).length).toBeLessThanOrEqual(5);
    expect(captured.at(-1)).toBe(6);
    // three builds every material again for another texture.
    expect(world.scene.environment).toBe(environment);
    expect(held()).toHaveLength(1);
  });

  it('is captured for a scene that is lit by it, and for no other', async () => {
    const captured = watchCaptures(behind);
    const { held, edit } = await openWindow();
    const { draw } = edit({ ...sky(), environmentMode: 'none' });
    draw();
    expect(captured).toEqual([]);
    expect(held()).toEqual([]);

    draw(sky());
    expect(captured).toHaveLength(1);
  });

  it('is of the sky without its sun disc, and of clouds that stand still', async () => {
    const captured = watchCaptures((scene) => {
      const mesh = behind(scene);
      return mesh instanceof SkyMesh ? [mesh.showSunDisc.value, mesh.cloudSpeed.value] : null;
    });
    const { edit } = await openWindow();
    const { world, draw } = edit(sky({ sunDisc: true, cloudSpeed: 0.001 }));
    draw();
    expect(captured).toEqual([[0, 0]]);
    expect(behind(world.scene)).toMatchObject({ showSunDisc: { value: 1 }, cloudSpeed: { value: 0.001 } });

    draw(sky({ sunDisc: false, cloudSpeed: 0.0005 }));
    expect(captured).toHaveLength(1);
  });

  it('is a colour’s in the smallest texture there is', async () => {
    const captured = watchCaptures(behind);
    const { held, edit } = await openWindow();
    const { draw } = edit({ background: '#336699', environmentMode: 'background' });
    draw();
    expect(captured).toEqual([new Color('#336699')]);
    expect(held()).toEqual([captureOf(16)]);
    // Which is left for one that shows more.
    draw(sky());
    expect(held()).toEqual([captureOf(256)]);
  });
});

describe('the light of an image', () => {
  const PICTURE = { width: 2, height: 1, levels: 2 };

  it('is captured from the image that is drawn, sent once, for the light and for the blur', async () => {
    const captured = watchCaptures(behind);
    const { gpu, held, landed, edit } = await openWindow();
    const image = { backgroundMode: 'texture', backgroundTexture: SKY } as const;
    const { world, draw } = edit(image);
    await landed();
    draw();
    expect(captured).toEqual([]);
    expect(held()).toEqual([PICTURE]);

    draw({ ...image, backgroundBlur: 0.5 });
    expect(captured).toEqual([behind(world.scene)]);
    draw({ ...image, backgroundBlur: 0.5, environmentMode: 'background' });
    expect(captured).toHaveLength(1);
    expect(held()).toEqual([PICTURE, captureOf(256)]);
    expect(gpu.sent).toBe(1);
  });

  it('is all that stays on the GPU of one that only lights', async () => {
    const captured = watchCaptures(behind);
    const { held, landed, edit } = await openWindow();
    const { world, draw } = edit({ environmentTexture: SKY });
    await landed();
    draw();
    expect(captured).toHaveLength(1);
    expect(world.scene.environment).toBeInstanceOf(Texture);
    expect(held()).toEqual([captureOf(256)]);
  });
});

describe('two that light by one capture', () => {
  /** A light that is captured from nothing, and how many times it was. */
  function source(key: string): LightSource & { captures: number } {
    const made = { key, face: 16, captures: 0, show: (capture: (scene: Scene) => void) => void ((made.captures += 1), capture(new Scene())) };
    return made;
  }

  async function two() {
    const { pass } = clock();
    const { renderer, gpu } = await countingRenderer();
    const ctx = systemContext(registries, { renderer });
    const [one, other] = [new Radiance(ctx), new Radiance(ctx)];
    return { gpu, pass, one, other };
  }

  it('part once one of them changes, the other’s left as it is', async () => {
    const { gpu, one, other } = await two();
    const [day, dusk] = [source('day'), source('dusk')];
    const light = one.of(day);
    expect(other.of(day)).toBe(light);
    expect(gpu.copies.size).toBe(1);

    expect(one.of(dusk)).not.toBe(light);
    expect(other.of(day)).toBe(light);
    // Held in its turn by whoever comes to the same.
    expect(other.of(dusk)).toBe(one.of(dusk));
  });

  it('are both given what was still to be captured, whose maker may go', async () => {
    const { pass, one, other } = await two();
    const [day, dusk] = [source('day'), source('dusk')];
    one.of(day);
    other.of(day);
    expect(day.captures).toBe(1);
    one.dispose();
    pass(1);
    // Alone, and too soon after the last: it waits.
    const light = other.of(dusk);
    expect(dusk.captures).toBe(0);
    expect(one.of(dusk)).toBe(light);
    expect(dusk.captures).toBe(1);
  });
});
