import { createEntity, createSceneId, noOverrides, type EntityTemplate } from '@three-studio/core';
import { createCamera, createLightEntity, createMeshEntity } from '@three-studio/render3d/core';
import { AssetCache, NULL_ASSET_RESOLVER, RenderHost, StudioTime, World } from '@three-studio/runtime';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { OrthographicCamera, PerspectiveCamera } from 'three/webgpu';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import { countingRenderer } from '../../../packages/runtime/test/render/rendererInNode';
import { standInForTheBrowser, takeTheBrowserBack } from '../../../packages/runtime/test/worldRig';
import { behind, watchCaptures } from './behind';
import { gameRegistries } from './registries';
import { falloff, skySource, surrounding, type Around } from './scenes';

/*
 * A scene is compiled while another plays, under what will surround it once it
 * is up: compiled under what surrounded the one that played, it was compiled
 * for nothing, and its first frame built every shader again.
 */

const registries = gameRegistries();

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const STEP = 1 / 60;

/** Boxes a batch draws and a sphere of its own, under a lamp that casts their shadows, seen by a camera of this kind. */
const field = (projection: 'perspective' | 'orthographic'): EntityTemplate[] => [
  ...Array.from({ length: 6 }, () => createMeshEntity('box')),
  createMeshEntity('sphere'),
  createLightEntity('directional'),
  createEntity('Camera', [{ ...createCamera(projection), main: true }]),
];

/** A game's view, drawing a scene that has a colour behind it and nothing else around, through an orthographic camera. */
async function openGame() {
  const { renderer, gpu } = await countingRenderer();
  renderer.shadowMap.enabled = true;
  const assets = new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 });
  const world = await World.play({
    time: new StudioTime(),
    registries,
    assets,
    renderer,
    settings: noOverrides(),
    document: sceneWith([...field('orthographic'), surrounding('Outside', { sky: skySource('color') })]),
  });
  const host = new RenderHost({ renderer });
  onTestFinished(() => {
    host.dispose();
    world.dispose();
  });
  host.show(world);
  const draw = (): void => {
    assets.beginFrame();
    world.frame(STEP);
    host.drawWorld(world);
  };
  draw();
  const lights = watchCaptures(behind);
  const compiled = vi.spyOn(renderer, 'compileAsync');
  return {
    /**
     * Has another scene compiled for its place, or to be beside it, then brings
     * it up: the camera it was compiled through, the lights captured by then, and
     * what its first frame wrote a shader for.
     */
    bringUp: async (templates: readonly EntityTemplate[], active: boolean) => {
      const scene = world.loadScene({ ...sceneWith(templates), id: createSceneId() });
      await scene.ready;
      await host.compile(scene, active);
      const captured = [...lights];
      gpu.written.length = 0;
      if (active) {
        if (world.activeScene !== null) world.unloadScene(world.activeScene);
        world.setActiveScene(scene);
      }
      world.startScene(scene);
      draw();
      return { camera: compiled.mock.lastCall?.[1], captured, left: gpu.written.map(({ name, type }) => name || type) };
    },
  };
}

const AROUND: Around = { sky: skySource('procedural'), light: {}, fog: { falloff: falloff('linear') } };

describe('a scene compiled behind another', () => {
  it('leaves no shader to its first frame: its sky, its light, its fog, its shadows and its batches are ready', async () => {
    const { bringUp } = await openGame();
    expect(await bringUp([...field('perspective'), surrounding('Outside', AROUND)], true)).toEqual({
      camera: expect.any(PerspectiveCamera),
      captured: [expect.any(SkyMesh)],
      left: [],
    });
  });

  it('is compiled under what is drawn already when it is to be beside it, with nothing around of its own', async () => {
    const { bringUp } = await openGame();
    const eye = createEntity('Camera', [{ ...createCamera('orthographic'), main: true }]);
    await bringUp([eye, surrounding('Outside', AROUND)], true);
    expect(await bringUp(field('perspective'), false)).toMatchObject({ camera: expect.any(OrthographicCamera), left: [] });
  });
});
