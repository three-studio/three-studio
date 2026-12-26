import { createEntity, fixedId } from '@three-studio/core';
import { physicsGravity, physicsLayers } from '@three-studio/physics/core';
import { PhysicsWorld, physicsDebugLines } from '@three-studio/physics/runtime';
import { Behaviour, type Entity } from '@three-studio/runtime';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prefabWith, sceneWith } from '../../../packages/core/test/fixtures';
import { physicsStats } from '../src/runtime/physicsOf';
import { gameRegistries } from './registries';
import { physicsRig, physicsRigOn, standInForTheBrowser, takeTheBrowserBack, withBody, withScript } from './rig';

/*
 * The solver starts with the first body of the page, and a game that has none
 * never instantiates its WebAssembly: a menu used to pay 70 ms for it, and a
 * page that refuses WebAssembly ran no game at all.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);
afterEach(() => {
  vi.restoreAllMocks();
});

const STEP = 1 / 60;
const CRATE = fixedId('asset', 'crate-prefab');

/** How often the page instantiates WebAssembly from here on. */
const instantiated = () => vi.spyOn(WebAssembly, 'instantiate');

describe('the solver', () => {
  // These two first: the page starts its solver once, and the next test finds it started.
  it('is asked for by no game without a body, whose scripts still read the world', async () => {
    const instantiate = instantiated();
    const read: unknown[] = [];
    class Asks extends Behaviour {
      override onUpdate() {
        const { physics } = this;
        const [above, down] = [{ x: 0, y: 5, z: 0 }, { x: 0, y: -1, z: 0 }];
        read.push(
          physics.gravity.y,
          physics.layers.length,
          physics.body(this.entity),
          physics.raycast(above, down, 10),
          physics.sphereCast(above, 1, down, 10),
          physics.overlapSphere(above, 1),
        );
      }
    }
    const rig = await physicsRig([withScript(createEntity('Asker'), Asks)]);

    rig.run(STEP);

    expect(read).toEqual([-9.81, 1, null, null, null, []]);
    expect([physicsStats(rig.world), physicsDebugLines(rig.world)]).toEqual([null, null]);
    expect(instantiate).not.toHaveBeenCalled();
  });

  it('that could not start is asked again by the next Play', async () => {
    instantiated().mockRejectedValueOnce(new Error('Out of memory.'));

    await expect(physicsRig([withBody('box', [0, 1, 0])])).rejects.toThrow('Out of memory.');
    await physicsRig([withBody('box', [0, 1, 0])]);
  });

  it('is made for no world stopped while it started, which nobody would give back', async () => {
    const physics = new PhysicsWorld(
      { gravity: physicsGravity.default, layers: physicsLayers.default, fixedStep: STEP },
      {
        scene: sceneWith([]),
        objects: { getObject: () => undefined },
        handleOf: () => {
          throw new Error('No query meets an entity here.');
        },
      },
    );

    const starting = physics.prepare();
    physics.dispose();
    await starting;

    expect(physics.stats).toBeNull();
  });

  it('comes in time for a script’s first body, which its script kicks at the next frame', async () => {
    const crates: Entity[] = [];
    class Thrower extends Behaviour {
      private frames = 0;

      override onUpdate() {
        this.frames += 1;
        const thrown = this.frames === 1 ? this.world.instantiate(CRATE)?.find('rigidbody') : undefined;
        if (thrown) crates.push(thrown);
        if (this.frames !== 2) return;
        for (const crate of crates) this.physics.body(crate)?.applyImpulse({ x: 5, y: 0, z: 0 });
      }
    }
    const box = withBody('box', [0, 0, 0], { gravityScale: 0, linearDamping: 0 });
    const prefabs = new Map([[CRATE, { ...prefabWith('Crate', [box], box.entity.id), id: CRATE }]]);
    const rig = await physicsRigOn(gameRegistries(), { prefabs })([withScript(createEntity('Thrower'), Thrower)]);

    // Held at the second frame until the solver has started, which takes turns of the event loop.
    for (let turn = 0; turn < 50 && physicsStats(rig.world) === null; turn += 1) {
      rig.run(STEP);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    rig.run(1);

    // 5 N·s on a crate of 1 kg: 5 m/s for a second.
    expect(crates.map(({ id }) => rig.solved(id).position.x)).toEqual([expect.closeTo(5, 0)]);
  });
});
