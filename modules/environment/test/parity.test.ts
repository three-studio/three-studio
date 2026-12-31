import { fixedId, noOverrides } from '@three-studio/core';
import { AssetCache } from '@three-studio/runtime';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { Texture, type Scene } from 'three/webgpu';
import { afterEach, expect, it, vi } from 'vitest';
import { digestOf, edited, played } from '../../../packages/editor/test/editRig';
import { filesOf, stubImages } from '../../../packages/runtime/test/assetFixtures';
import { rendererInNode } from '../../../packages/runtime/test/render/rendererInNode';
import { behind, watchCaptures } from './behind';
import { falloff, skySource, under } from './scenes';
import { windowRegistries } from './windowRegistries';

/* What surrounds a scene, the same in the edit view and in Play. How the two are compared is the editor's own `parity.test.ts`. */

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const registries = windowRegistries();

/** What is seen behind a scene, as two of them can be compared: each has a dome of its own, and a texture on the same image. */
function seen(scene: Scene): unknown {
  const shown = behind(scene);
  if (shown instanceof SkyMesh) return [shown.turbidity.value, shown.sunPosition.value.toArray()];
  return shown instanceof Texture ? shown.source : shown;
}

it.each(['color', 'image', 'procedural'] as const)('is the same in the edit view and in Play, under a sky of source %s', async (kind) => {
  stubImages();
  watchCaptures(seen);
  const files = filesOf(registries, () => 'http://127.0.0.1/dusk.png');
  const shared = {
    registries,
    assets: new AssetCache(registries, { resolver: files, idleBudgetBytes: 0 }),
    settings: noOverrides(),
    libraries: new Map(),
    renderer: rendererInNode(),
  };
  const turned = { ...skySource('image'), assetId: fixedId('asset', 'dusk'), rotation: 1 };
  const scene = under({
    sky: kind === 'image' ? turned : skySource(kind),
    light: { intensity: 2 },
    fog: { falloff: { ...falloff('linear'), near: 3, far: 9 } },
  });

  const [projection, world] = [await edited(scene, shared), await played(scene, shared)];
  await new Promise((resolve) => setTimeout(resolve, 0));
  const [view, running] = [digestOf(projection.world), digestOf(world)];

  expect(view.environment).toEqual(running.environment);
  expect(running.environment).toMatchObject({
    environmentIntensity: 2,
    environmentRotationY: kind === 'image' ? 1 : 0,
    fog: { mode: 'linear', near: 3, far: 9 },
  });
  expect(seen(world.scene)).not.toBeNull();
  expect(seen(world.scene)).toEqual(seen(projection.scene));
  // One light for both, on the window's one renderer.
  expect(world.scene.environment).toBeInstanceOf(Texture);
  expect(world.scene.environment).toBe(projection.scene.environment);
});
