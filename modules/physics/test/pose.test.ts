import { createEntity } from '@three-studio/core';
import { Behaviour } from '@three-studio/runtime';
import { Quaternion, Vector3 } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ground,
  nest,
  physicsRig,
  standInForTheBrowser,
  takeTheBrowserBack,
  withBody,
  withScript,
} from './rig';

/*
 * A body is drawn where the solver holds it, turned as the solver turns it.
 *
 * A ball rolling down a slope was drawn sliding: every body the solver turned
 * was drawn at the identity from its first frame, while its body rolled.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

describe('a body is drawn as the solver holds it', () => {
  it('a ball rolling down a slope is drawn turned as its body turns', async () => {
    // Drawn at its body, so the two can be compared at any moment.
    const ball = withBody('sphere', [0, 1, 0], { interpolate: false });
    const rig = await physicsRig([ground(15), ball]);

    rig.run(1);

    const drawn = rig.drawn(ball.entity.id).quaternion;
    expect(drawn.angleTo(rig.solved(ball.entity.id).quaternion)).toBeLessThan(1e-4);
    // Rolled, not slid: the identity is where it used to be drawn.
    expect(drawn.angleTo(new Quaternion())).toBeGreaterThan(1);
  });

  it('a nested body is drawn where its body is, whichever the table lists first', async () => {
    const parent = withBody('box', [0, 3, 0], { interpolate: false });
    parent.entity.transform.rotation = [0, 0, Math.PI / 6];
    const child = withBody('sphere', [3, 2, 0], { interpolate: false });
    child.entity.parent = parent.entity.id;
    parent.entity.children = [child.entity.id];
    // The child first on purpose: written before its parent, it was placed
    // against the pose its parent was about to leave, one frame of the fall off
    // its body.
    const rig = await physicsRig([child, parent]);

    rig.run(0.5);

    for (const { entity } of [parent, child]) {
      const drawn = rig.drawn(entity.id);
      const solved = rig.solved(entity.id);
      expect(drawn.position.distanceTo(solved.position)).toBeLessThan(1e-5);
      expect(drawn.quaternion.angleTo(solved.quaternion)).toBeLessThan(1e-4);
    }
  });
});

/*
 * A parent's pose is worked out once for the run of siblings drawn after it:
 * each must still be placed under its own, where that one stands this frame.
 */
describe('siblings under entities that move', () => {
  it('are each drawn at its body, listed one parent after the other or not', async () => {
    class Turns extends Behaviour {
      override onUpdate(delta: number) {
        this.transform.position.x += delta;
        this.transform.rotation.y += delta;
      }
    }
    const weightless = { gravityScale: 0, interpolate: false, linearDamping: 0, angularDamping: 0 };
    const turning = withScript(createEntity('Turning', []), Turns);
    const falling = withBody('box', [20, 0, 0], { interpolate: false });
    const arms = [turning, falling];
    const hands = [0, 1, 2, 3, 4, 5].map((i) => withBody('box', [2 * i, 3, 0], weightless));
    // Under one and the other by turns, then two under the same.
    arms.forEach((arm, a) => nest(arm, ...hands.filter((_, i) => (i < 4 ? i % 2 : i - 4) === a)));
    const rig = await physicsRig([...arms, ...hands]);
    for (const { entity } of hands) rig.body(entity.id).angularVelocity = { x: 0, y: 0, z: 1 };

    for (let frame = 0; frame < 30; frame += 1) {
      rig.run(1 / 60);
      for (const { entity } of hands) {
        const [drawn, solved] = [rig.drawn(entity.id), rig.solved(entity.id)];
        expect(drawn.position.distanceTo(solved.position)).toBeLessThan(1e-5);
        expect(drawn.quaternion.angleTo(solved.quaternion)).toBeLessThan(1e-3);
      }
    }
    expect(rig.drawn(turning.entity.id).position.x).toBeGreaterThan(0.4);
    expect(rig.drawn(falling.entity.id).position.y).toBeLessThan(-1);
  });
});

/*
 * A body asleep is not read from the solver again until it wakes, and is drawn
 * where it fell asleep: what is drawn must not tell the two apart.
 */
describe('a body asleep', () => {
  it('is drawn where it sleeps under an entity that moves', async () => {
    class Slide extends Behaviour {
      static going = false;
      override onFixedUpdate(step: number) {
        if (Slide.going) this.transform.position.x += 2 * step;
      }
    }
    const arm = withScript(createEntity('Arm', []), Slide);
    arm.entity.transform.position = [0, 5, 0];
    const hand = withBody('box', [2, 0, 0], { gravityScale: 0, interpolate: false });
    const rig = await physicsRig([nest(arm, hand), hand]);
    // Still for longer than Rapier waits before it puts a body to sleep.
    rig.run(4);

    Slide.going = true;
    rig.run(1);

    expect(rig.drawn(arm.entity.id).position.x).toBeGreaterThan(1.9);
    expect(rig.solved(hand.entity.id).position.distanceTo(new Vector3(2, 5, 0))).toBeLessThan(1e-6);
    expect(rig.drawn(hand.entity.id).position.distanceTo(rig.solved(hand.entity.id).position)).toBeLessThan(1e-6);
  });

  it('is drawn between its ticks again once something wakes it', async () => {
    // Interpolated, as a Rigid Body is made.
    const box = withBody('box', [0, 0.5, 0]);
    const rig = await physicsRig([ground(), box]);
    rig.run(4);

    rig.body(box.entity.id).applyImpulse({ x: 0, y: 5, z: 0 });
    let began = rig.solved(box.entity.id).position;
    for (let frame = 0; frame < 15; frame += 1) {
      rig.run(rig.world.fixedStep);
      // A frame of one tick ends where its next begins: drawn where this one began.
      expect(rig.drawn(box.entity.id).position.distanceTo(began)).toBeLessThan(1e-5);
      began = rig.solved(box.entity.id).position;
    }
    expect(began.y).toBeGreaterThan(0.7);
  });
});
