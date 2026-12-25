import { Euler, Quaternion } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Behaviour } from '../../src/scripting/ScriptHost';
import { physicsOf } from '../../src/physics/physicsOf';
import {
  ground,
  physicsRig,
  platform,
  standInForTheBrowser,
  takeTheBrowserBack,
  withBody,
  withScript,
} from './rig';

/*
 * Who drives a body. A kinematic body follows its entity's transform, so a
 * script moves it by moving its entity, and what rests on it rides along. A
 * write to the transform of a body the solver or a character moves puts the
 * body there: the write is a teleport, and the world never undoes it.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

/** On its 30th tick, puts its entity at (5, 10, 0), turned a radian about y. */
class MoveOnce extends Behaviour {
  private ticks = 0;

  override onFixedUpdate() {
    this.ticks += 1;
    if (this.ticks !== 30) return;
    this.transform.position.set(5, 10, 0);
    this.transform.rotation.set(0, 1, 0);
  }
}

describe('a kinematic body', () => {
  it('moved by its script at 2 m/s is 2 m on a second later, and carries a box resting on it', async () => {
    // The world copied the platform's body, which nothing had moved, over its
    // entity every frame: the script's move was undone before it was drawn, and
    // a moving platform stood at x = 0 for ever.
    const moving = platform();
    const crate = withBody('box', [0, 0.5, 0]);
    const rig = await physicsRig([moving, crate]);

    rig.run(1.5);

    expect(Math.abs(rig.drawn(moving.entity.id).position.x - 2)).toBeLessThan(1e-9);
    expect(Math.abs(rig.solved(moving.entity.id).position.x - 2)).toBeLessThan(1e-6);
    const carried = rig.solved(crate.entity.id).position;
    expect(carried.x).toBeGreaterThan(1.5);
    expect(Math.abs(carried.y - 0.5)).toBeLessThan(0.05);
  });
});

describe("a write to a body's transform", () => {
  it('puts a falling ball there, turned as written, falling as fast', async () => {
    // The world copied the body back over the write, and the ball fell on from
    // where it had been, as if nothing had been written.
    const ball = withScript(withBody('sphere', [0, 10, 0]), MoveOnce);
    const rig = await physicsRig([ball]);

    rig.run(0.5);

    const moved = rig.solved(ball.entity.id);
    expect(Math.abs(moved.position.x - 5)).toBeLessThan(1e-6);
    const written = new Quaternion().setFromEuler(new Euler(0, 1, 0));
    expect(moved.quaternion.angleTo(written)).toBeLessThan(1e-6);

    rig.run(0.1);
    // From rest it would drop 5 cm. Keeping its half second of fall, about 54.
    expect(moved.position.y - rig.solved(ball.entity.id).position.y).toBeGreaterThan(0.4);
  });

  it('leaves a disabled body alone, and puts it where its entity is once enabled again', async () => {
    const ball = withBody('sphere', [0, 0.5, 0]);
    const rig = await physicsRig([ground(), ball]);
    rig.run(0.5);
    const rested = rig.solved(ball.entity.id);

    const body = physicsOf(rig.world)?.body(ball.entity.id);
    const object = rig.world.binder.getObject(ball.entity.id);
    if (!body || !object) throw new Error('The ball was not built.');
    body.enabled = false;
    object.position.set(3, 2, 0);
    rig.run(0.5);

    const held = rig.solved(ball.entity.id);
    expect(held.position.distanceTo(rested.position)).toBeLessThan(1e-6);
    expect(held.quaternion.angleTo(rested.quaternion)).toBeLessThan(1e-6);
    expect(object.position.toArray()).toEqual([3, 2, 0]);

    // Enabled again, it stayed where it had been disabled, and the world then
    // wrote it back over the entity that had been moved meanwhile.
    body.enabled = true;
    rig.world.frame(rig.world.fixedStep);
    expect(Math.abs(rig.solved(ball.entity.id).position.x - 3)).toBeLessThan(1e-6);
  });
});
