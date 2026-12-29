import { noOverrides, type EntityTemplate } from '@three-studio/core';
import { Object3D, PerspectiveCamera } from 'three/webgpu';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import * as samples from '../../../test/samples/core';
import { sceneWith } from '../../core/test/fixtures';
import { AssetCache } from '../src/assets/AssetCache';
import { NULL_ASSET_RESOLVER } from '../src/assets/AssetResolver';
import { RenderHost } from '../src/render/RenderHost';
import { StudioTime } from '../src/time/StudioTime';
import { World, type EditWorldOptions } from '../src/world/World';
import { sampledRegistries } from './registries';
import { rendererInNode } from './render/rendererInNode';

/*
 * A world's matrices are computed for the draw, by one walk, and by no pass of
 * three's; its drawings are then told. What a host shows of a world is what this
 * leaves, whether the game runs, is held, or is the edit view, where nothing runs
 * at all.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

function optionsFor(templates: readonly EntityTemplate[]): EditWorldOptions {
  const registries = sampledRegistries();
  return {
    time: new StudioTime(),
    document: sceneWith(templates),
    registries,
    assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
    settings: noOverrides(),
  };
}

async function playing(templates: readonly EntityTemplate[]): Promise<World> {
  const world = await World.play(optionsFor(templates));
  onTestFinished(() => world.dispose());
  return world;
}

/** Boxes, a metre apart. */
const crates = (count: number): EntityTemplate[] =>
  Array.from({ length: count }, (_, index) => {
    const crate = samples.boxEntity();
    crate.entity.transform.position = [index, 0, 0];
    return crate;
  });

describe('a draw of a world', () => {
  it('walks it once, however many passes the renderer makes of it', () => {
    const world = World.edit(optionsFor(crates(2)));
    onTestFinished(() => world.dispose());
    let walks = 0;
    class Counted extends Object3D {
      override updateMatrixWorld(force?: boolean): void {
        walks += 1;
        super.updateMatrixWorld(force);
      }
    }
    world.scene.add(new Counted());
    const renderer = rendererInNode();
    // The view's, then a point light's six faces, each asking as three's does.
    vi.spyOn(renderer, 'render').mockImplementation((scene) => {
      for (let pass = 0; pass < 7; pass += 1) if (scene.matrixWorldAutoUpdate === true) scene.updateMatrixWorld();
    });

    new RenderHost({ renderer }).drawWorld(world, new PerspectiveCamera());

    expect(walks).toBe(1);
  });

  it('goes through the world’s own camera unless given another', async () => {
    const world = await playing([]);
    const renderer = rendererInNode();
    const render = vi.spyOn(renderer, 'render').mockImplementation(() => {});
    const host = new RenderHost({ renderer });
    const editors = new PerspectiveCamera();

    host.drawWorld(world);
    host.drawWorld(world, editors);

    expect(render.mock.calls).toEqual([
      [world.scene, world.cameras.active],
      [world.scene, editors],
    ]);
  });
});
