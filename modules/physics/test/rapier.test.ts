import { assertDefined, type EntityTemplate } from '@three-studio/core';
import { createJointMotion } from '@three-studio/physics/core';
import { physicsOf } from '@three-studio/physics/runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { physicsStats } from '../src/runtime/physicsOf';
import {
  block,
  colliderOf,
  physicsRig,
  standInForTheBrowser,
  takeTheBrowserBack,
  withBody,
  withJoint,
} from './rig';

/*
 * What the world's tick takes on trust from Rapier 0.21. It steps the physics
 * pipeline itself rather than through `World.step`, which after each step walks
 * every handle to map into Rapier's JS tables what WebAssembly made and unmap
 * what it removed. So whatever the world makes must be in those tables as it is
 * made, and out of them as it is removed. Nor does it take a body out through
 * `World.removeRigidBody`, which walks every collider after each: it takes them
 * from Rapier's raw set, and sweeps its table once for them all. An upgrade that
 * changes any of these fails here first. Read through `physicsStats`, whose Rapier counts are those
 * tables' sizes; Rapier itself stays out of tests (`architecture.test.ts`).
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

/** A box hinged under `hook`, a metre below it. */
function hanging(hook: EntityTemplate): EntityTemplate {
  return withJoint(withBody('box', [0, 2, 0]), {
    anchor: [0, 1, 0],
    connectedEntityId: hook.entity.id,
    motion: { ...createJointMotion('hinge'), axis: [0, 0, 1] },
  });
}

describe('Rapier, stepped through its pipeline', () => {
  it('holds a body, its collider and its joint in its tables as they are made, before any step', async () => {
    const hook = block([0, 3, 0], [0.2, 0.2, 0.2]);
    const rig = await physicsRig([hook]);
    const before = assertDefined(physicsStats(rig.world), 'the world’s physics');

    rig.world.spawn(hanging(hook));
    rig.world.reconcile();

    expect(physicsStats(rig.world)).toEqual({
      bodies: before.bodies + 1,
      colliders: before.colliders + 1,
      joints: 1,
      rapierBodies: before.rapierBodies + 1,
      rapierColliders: before.rapierColliders + 1,
      rapierJoints: 1,
      rapierControllers: 0,
    });
  });

  it('finds by ray, after a step that maps nothing, a collider made since the last', async () => {
    const rig = await physicsRig([block([0, 0, 0], [1, 1, 1])]);
    const step = block([4, 0.5, 0], [1, 1, 1]);

    rig.world.spawn(step);
    rig.world.reconcile();
    rig.run(rig.world.fixedStep);

    const hit = physicsOf(rig.world)?.raycast({ x: 4, y: 10, z: 0 }, { x: 0, y: -1, z: 0 }, 20);
    expect(hit?.entity.id).toBe(step.entity.id);
  });

  it('takes a body, a collider and a joint out of its tables as they are removed, before any step', async () => {
    const hook = block([0, 3, 0], [0.2, 0.2, 0.2]);
    const box = hanging(hook);
    const ball = withBody('sphere', [3, 2, 0]);
    const rig = await physicsRig([hook, box, ball]);
    const before = assertDefined(physicsStats(rig.world), 'the world’s physics');

    rig.world.destroy(box.entity.id);
    rig.world.deleteComponent(ball.entity.id, colliderOf(ball).id);
    rig.world.reconcile();

    expect(physicsStats(rig.world)).toMatchObject({
      rapierBodies: before.rapierBodies - 1,
      rapierColliders: before.rapierColliders - 2,
      rapierJoints: before.rapierJoints - 1,
    });
  });

  it('takes many bodies out at once, whose places in its tables the next ones take in the same pass', async () => {
    const crates = (first: number, height: number) =>
      Array.from({ length: 20 }, (_, i) => withBody('box', [first + i * 4, height, 0], { gravityScale: 0 }));
    const [going, staying] = [crates(0, 1), crates(2, 1)];
    // Side by side in the tables, so that a slot freed is between two still held.
    const rig = await physicsRig(going.flatMap((crate, i) => [crate, ...staying.slice(i, i + 1)]));
    rig.run(rig.world.fixedStep);
    const before = assertDefined(physicsStats(rig.world), 'the world’s physics');
    const handlesOf = (list: readonly EntityTemplate[]) => list.map((crate) => rig.body(crate.entity.id));
    const [gone, kept] = [handlesOf(going), handlesOf(staying)];

    const coming = crates(0, 20);
    for (const crate of going) rig.world.destroy(crate.entity.id);
    for (const crate of coming) rig.world.spawn(crate);
    rig.world.reconcile();

    expect(physicsStats(rig.world)).toMatchObject({
      rapierBodies: before.rapierBodies,
      rapierColliders: before.rapierColliders,
    });
    // A handle reaches its own body, or none, and never the one now in its place.
    for (const body of gone) expect(body.position.y).toBe(0);
    kept.forEach((body, i) => expect([body.position.x, body.position.y]).toEqual([2 + i * 4, 1]));
    rig.run(rig.world.fixedStep);
    const physics = assertDefined(physicsOf(rig.world), 'the world’s physics');
    coming.forEach((crate, i) => {
      expect(rig.solved(crate.entity.id).position.y).toBe(20);
      const hit = physics.raycast({ x: i * 4, y: 30, z: 0 }, { x: 0, y: -1, z: 0 }, 50);
      expect(hit?.entity.id).toBe(crate.entity.id);
    });

    for (const crate of [...staying, ...coming]) rig.world.destroy(crate.entity.id);
    rig.world.reconcile();
    expect(physicsStats(rig.world)).toMatchObject({ rapierBodies: 0, rapierColliders: 0 });
  });
});
