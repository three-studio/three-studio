import {
  assertDefined,
  createEntity,
  createMeshEntity,
  renderingBatching,
  type EntityId,
  type EntityTemplate,
} from '@three-studio/core';
import { BatchedMesh, Matrix4, Object3D, PerspectiveCamera, Vector3 } from 'three/webgpu';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { nest, sceneWith, settingsWith } from '../../core/test/fixtures';
import { AssetCache } from '../src/assets/AssetCache';
import { NULL_ASSET_RESOLVER } from '../src/assets/AssetResolver';
import { RenderHost } from '../src/render/RenderHost';
import { resolveEntityId } from '../src/systems/identity';
import { StudioTime } from '../src/time/StudioTime';
import { World, type EditWorldOptions } from '../src/world/World';
import { builtInRegistries } from './registries';
import { rendererInNode } from './render/rendererInNode';

/*
 * A world's matrices are computed for the draw, by one walk, and by no pass of
 * three's; its batches are then told of what moved alone. What a host shows of a
 * world is what this leaves, whether the game runs, is held, or is the edit
 * view, where nothing runs at all.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const STEP = 1 / 60;

function optionsFor(templates: readonly EntityTemplate[]): EditWorldOptions {
  const registries = builtInRegistries();
  return {
    time: new StudioTime(),
    document: sceneWith(templates),
    registries,
    assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
    settings: settingsWith([renderingBatching, true]),
  };
}

async function playing(templates: readonly EntityTemplate[]): Promise<World> {
  const world = await World.play(optionsFor(templates));
  onTestFinished(() => world.dispose());
  return world;
}

/** Boxes a batch draws, a metre apart. */
const crates = (count: number): EntityTemplate[] =>
  Array.from({ length: count }, (_, index) => {
    const crate = createMeshEntity('box');
    crate.entity.transform.position = [index, 0, 0];
    return crate;
  });

function batchOf(world: World): BatchedMesh {
  const [batch, ...others] = world.binder.root.children.filter((child) => child instanceof BatchedMesh);
  expect(others).toEqual([]);
  return assertDefined(batch, 'the batch');
}

/** Where the batch draws an entity. */
function drawnAt(world: World, entityId: EntityId): number[] {
  const batch = batchOf(world);
  for (let slot = 0; slot < batch.maxInstanceCount; slot += 1) {
    const drawn = world.binder.objectAt({ object: batch, batchId: slot, distance: 1, point: new Vector3() });
    if (resolveEntityId(drawn) !== entityId) continue;
    const matrix = new Matrix4();
    batch.getMatrixAt(slot, matrix);
    return new Vector3().setFromMatrixPosition(matrix).toArray();
  }
  throw new Error(`no batch draws "${entityId}"`);
}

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

  it('tells a batch of what was placed again alone, and nothing while nothing moves', async () => {
    const field = crates(6);
    const world = await playing(field);
    const written = vi.spyOn(BatchedMesh.prototype, 'setMatrixAt');
    const draw = (): number => {
      written.mockClear();
      world.frame(STEP);
      world.prepareDraw();
      return written.mock.calls.length;
    };

    expect(draw()).toBe(6);
    // three sends the whole texture of a batch's matrices again for each.
    expect(draw()).toBe(0);

    const { entity } = assertDefined(field[2], 'a crate');
    world.binder.getObject(entity.id)?.position.setY(3);
    expect(draw()).toBe(1);
    expect(drawnAt(world, entity.id)).toEqual([2, 3, 0]);
    expect(draw()).toBe(0);

    // Asked where it stands, as physics and scripts ask every frame.
    world.binder.getObject(entity.id)?.getWorldPosition(new Vector3());
    expect(draw()).toBe(0);
  });

  it('tells a batch of a newcomer alone, one in the slot of another gone included', async () => {
    const field = crates(5);
    const world = await playing(field);
    world.prepareDraw();
    const batch = batchOf(world);
    const written = vi.spyOn(batch, 'setMatrixAt');
    const newcomer = createMeshEntity('box');
    newcomer.entity.transform.position = [0, 7, 0];

    world.destroy(assertDefined(field[1], 'a crate').entity.id);
    world.spawn(newcomer);
    world.frame(STEP);
    world.prepareDraw();

    expect(batchOf(world)).toBe(batch);
    expect(written).toHaveBeenCalledTimes(1);
    expect(drawnAt(world, newcomer.entity.id)).toEqual([0, 7, 0]);
  });

  it('shows what was changed while the game is held, with no frame', async () => {
    const field = crates(5);
    const { entity } = assertDefined(field[0], 'a crate');
    const world = await playing(field);
    world.frame(STEP);
    world.prepareDraw();

    world.binder.getObject(entity.id)?.position.setZ(4);
    const newcomer = createMeshEntity('box');
    newcomer.entity.transform.position = [0, 0, 9];
    world.spawn(newcomer);
    world.reconcile();
    world.prepareDraw();

    expect(drawnAt(world, entity.id)).toEqual([0, 0, 4]);
    expect(drawnAt(world, newcomer.entity.id)).toEqual([0, 0, 9]);
  });

  it('follows, in the edit view, a parent its gizmo moves before the document hears of it', () => {
    const pallet = createEntity('Pallet');
    const load = crates(4);
    const world = World.edit(optionsFor([nest(pallet, ...load), ...load]));
    onTestFinished(() => world.dispose());
    world.prepareDraw();

    world.binder.getObject(pallet.entity.id)?.position.setX(10);
    world.prepareDraw();

    expect(load.map(({ entity }) => drawnAt(world, entity.id))).toEqual([
      [10, 0, 0],
      [11, 0, 0],
      [12, 0, 0],
      [13, 0, 0],
    ]);
  });
});
