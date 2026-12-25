import { createComponentId } from '@three-studio/core';
import { createDefaultLayer, physicsLayers, rigidbodyType, type CollisionLayer } from '@three-studio/physics/core';
import { physicsOf } from '@three-studio/physics/runtime';
import { Behaviour } from '@three-studio/runtime';
import { Vector3 } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { settingsWith } from '../../../packages/core/test/fixtures';
import {
  CHARACTER,
  block,
  componentOf,
  earOnEachCollider,
  ground,
  nest,
  onLayer,
  physicsRigOn,
  platform,
  recording,
  sensor,
  standInForTheBrowser,
  takeTheBrowserBack,
  withBody,
  withScript,
} from '../../physics/test/rig';
import { gameRegistries } from './registries';
import { player } from './rig';

/*
 * A player walking through physics, on keys a person presses: what stops it,
 * what it pushes, what carries it, what hears it go by, and what puts it
 * elsewhere.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

// Registries of this file's own, so the Ear on each Collider reaches no other file's worlds.
const registries = gameRegistries();
const { said } = earOnEachCollider(registries);
const physicsRig = physicsRigOn(registries);

/** The player's layer, and a ghost one that passes through it. */
const LAYERS: CollisionLayer[] = [
  createDefaultLayer(),
  { id: 'player', name: 'Player', ignores: [] },
  { id: 'ghost', name: 'Ghost', ignores: ['player'] },
];

describe('a player walking', () => {
  it('pushes a ball it walks into, and both are drawn where their bodies are', async () => {
    const ball = withBody('sphere', [0, 0.5, -2], { interpolate: false });
    const walker = player([0, 1, 0]);
    const rig = await physicsRig([ground(), ball, walker]);

    rig.run(0.5);
    rig.press('KeyW');
    rig.run(1.5);

    const drawn = rig.drawn(ball.entity.id);
    expect(drawn.position.z).toBeLessThan(-3);
    expect(drawn.quaternion.angleTo(rig.solved(ball.entity.id).quaternion)).toBeLessThan(1e-4);
    // Stopped: a character is drawn between its last two ticks, up to one
    // behind its body while it walks. Not quite still even then: after a walk
    // it sits inside its skin, and Rapier's controller nudges it back out by a
    // tenth of a millimetre a tick.
    rig.release('KeyW');
    rig.run(0.5);
    const at = rig.drawn(walker.entity.id).position;
    expect(at.distanceTo(rig.solved(walker.entity.id).position)).toBeLessThan(1e-3);
  });

  it('walks on a dynamic body, and stays upright', async () => {
    // A Rigid Body added before the Player Controller kept its Dynamic type: the
    // solver drove the body, the character's targets moved nothing, and the
    // player stood still.
    const walker = player([0, 1, 0], { bodyType: 'dynamic' });
    const rig = await physicsRig([ground(), walker]);

    rig.run(0.5);
    const from = rig.drawn(walker.entity.id).position;
    rig.press('KeyW');
    rig.run(1);

    const { position, quaternion } = rig.drawn(walker.entity.id);
    expect(from.z - position.z).toBeGreaterThan(4);
    const up = new Vector3(0, 1, 0);
    expect(up.clone().applyQuaternion(quaternion).angleTo(up)).toBeLessThan((1 * Math.PI) / 180);
  });

  it('is driven by its controller, whatever type its body is tuned to', async () => {
    const walker = player([0, 1, 0]);
    const rig = await physicsRig([ground(), walker]);
    rig.run(0.5);

    rig.world.putComponent(walker.entity.id, { ...componentOf(walker, 'rigidbody'), bodyType: 'dynamic' });
    rig.world.reconcile();
    const from = rig.drawn(walker.entity.id).position;
    rig.press('KeyW');
    rig.run(1);

    expect(from.z - rig.drawn(walker.entity.id).position.z).toBeGreaterThan(4);
  });

  it('walks on a kinematic body as on a fixed one', async () => {
    // Rapier's controller stopped a move along a kinematic floor at once, again
    // and again, then gave up: a player walked 0.4 m of the 9 it walked on a
    // fixed floor, and sank into it.
    const floor = block([0, -0.25, 0], [40, 0.5, 40]);
    floor.components.push({ ...rigidbodyType.create(), bodyType: 'kinematicPosition' });
    const walker = player([0, 1, 0]);
    const rig = await physicsRig([floor, walker]);

    rig.run(0.5);
    const from = rig.solved(walker.entity.id).position;
    rig.press('KeyW');
    rig.run(1);

    const { position } = rig.solved(walker.entity.id);
    expect(from.z - position.z).toBeGreaterThan(4);
    expect(Math.abs(position.y - from.y)).toBeLessThan(0.005);
  });

  it('walks through a sensor as if it were not there', async () => {
    // Rapier's controller sweeps a sensor as it sweeps a wall: the player
    // stopped dead at a trigger zone's face, and could never set it off.
    const walker = player([0, 1, 0]);
    const rig = await physicsRig([ground(), sensor([0, 1, -3], [2, 2, 2]), walker]);

    rig.run(0.5);
    const from = rig.drawn(walker.entity.id).position;
    rig.press('KeyW');
    rig.run(1);

    expect(from.z - rig.drawn(walker.entity.id).position.z).toBeGreaterThan(4);
  });

  it('walks through a wall its layer ignores, and stops at one it touches', async () => {
    // With no groups, Rapier's controller swept every collider: the player
    // stopped at a wall its layer passes through, its radius and offset short.
    const walker = onLayer(player([0, 1, 0]), 'player');
    const ghost = onLayer(block([0, 1, -3], [4, 2, 0.2]), 'ghost');
    const wall = block([0, 1, -6], [4, 2, 0.2]);
    const rig = await physicsRig([walker, ground(), ghost, wall], settingsWith([physicsLayers, LAYERS]));

    rig.run(0.5);
    rig.press('KeyW');
    rig.run(1.5);

    // The wall's face at −5.9, less the radius and the offset: −5.5799 measured.
    expect(Math.abs(rig.solved(walker.entity.id).position.z - -5.58)).toBeLessThan(0.01);
  });

  it('pushes nothing whose layer it ignores', async () => {
    const ball = onLayer(withBody('sphere', [0, 0.5, -2], { interpolate: false }), 'ghost');
    const walker = onLayer(player([0, 1, 0]), 'player');
    const rig = await physicsRig([ground(), ball, walker], settingsWith([physicsLayers, LAYERS]));

    rig.run(0.5);
    const from = rig.solved(ball.entity.id).position;
    rig.press('KeyW');
    rig.run(1.5);

    expect(rig.solved(ball.entity.id).position.distanceTo(from)).toBeLessThan(1e-3);
    expect(rig.solved(walker.entity.id).position.z).toBeLessThan(-4);
  });

  it('climbs a step its step height clears, and no higher', async () => {
    // A 0.5 m step, its face a metre ahead of the player. The world used to
    // climb 0.4 m for every character, whatever its level was built around.
    async function walkAt(stepHeight: number) {
      const walker = player([0, 1, 0], { controller: { stepHeight } });
      const rig = await physicsRig([ground(), block([0, 0.25, -6], [4, 0.5, 10]), walker]);
      rig.run(0.5);
      const settled = rig.drawn(walker.entity.id).position;
      rig.press('KeyW');
      rig.run(1);
      return { settled, walked: rig.drawn(walker.entity.id).position };
    }

    const over = await walkAt(0.6);
    expect(over.walked.y - over.settled.y).toBeGreaterThan(0.4);

    const under = await walkAt(0.3);
    expect(under.walked.z).toBeGreaterThan(-1);
    expect(under.walked.y).toBeCloseTo(under.settled.y, 1);
  });

  it('leaves no body in the world while it flies', async () => {
    // A ball dropped on a flying player's spawn landed on a capsule nobody could
    // see: the body stayed there, while the player flew elsewhere.
    const ball = withBody('sphere', [0, 3, 0]);
    const rig = await physicsRig([player([0, 1, 0], { controller: { mode: 'fly' } }), ball, ground()]);

    rig.run(2);

    const { position } = rig.drawn(ball.entity.id);
    expect(position.y).toBeCloseTo(0.5, 1);
    expect(Math.abs(position.x)).toBeLessThan(1e-3);
    expect(Math.abs(position.z)).toBeLessThan(1e-3);
  });

  it('stands while it has no Collider, the rest going on, and walks once given another', async () => {
    // Its character asked the solver to sweep a Collider taken out: it threw at
    // the second frame, and every frame after that did too.
    const walker = player([0, 1, 0]);
    const ball = withBody('sphere', [5, 40, 0]);
    const rig = await physicsRig([ground(), ball, walker]);
    rig.run(0.5);
    const collider = componentOf(walker, 'collider');

    rig.press('KeyW');
    rig.world.deleteComponent(walker.entity.id, collider.id);
    rig.run(1 / 60);
    const from = rig.solved(walker.entity.id).position;
    const { y } = rig.solved(ball.entity.id).position;
    rig.run(0.5);
    expect(rig.solved(walker.entity.id).position.distanceTo(from)).toBeLessThan(1e-3);
    expect(rig.solved(ball.entity.id).position.y).toBeLessThan(y - 1);

    rig.world.putComponent(walker.entity.id, { ...collider, id: createComponentId() });
    rig.run(1);
    const { position } = rig.solved(walker.entity.id);
    expect(from.z - position.z).toBeGreaterThan(4);
    // On the floor, which it met as from a fall: within its skin.
    expect(Math.abs(position.y - from.y)).toBeLessThan(CHARACTER.offset);
  });

  it('is one to a body: asked again, the world gives none, and the player walks on', async () => {
    // Two would each set the body's target on every tick, the last one winning.
    const walker = player([0, 1, 0]);
    const rig = await physicsRig([ground(), walker]);

    expect(physicsOf(rig.world)?.createCharacterController(walker.entity.id, CHARACTER)).toBeNull();

    rig.press('KeyW');
    rig.run(1);
    expect(rig.solved(walker.entity.id).position.z).toBeLessThan(-4);
  });

  it('walks with a collider riding its body', async () => {
    const walker = player([0, 1, 0]);
    // 0.1 m in front of the capsule.
    const held = block([0, 0, -0.6], [0.4, 0.4, 0.4]);
    nest(walker, held);
    const rig = await physicsRig([ground(), walker, held]);

    rig.run(0.5);
    const start = rig.solved(walker.entity.id).position.z;
    rig.press('KeyW');
    rig.run(1);

    expect(start - rig.solved(walker.entity.id).position.z).toBeGreaterThan(4);
  });

  it('moves its camera on every frame at 120 Hz', async () => {
    const walker = player([0, 1, 0]);
    const rig = await physicsRig([ground(), walker]);

    rig.run(0.5);
    rig.press('KeyW');
    // Up to speed first: a body at rest is drawn at rest, between ticks or not.
    rig.run(0.25);

    let was = rig.world.cameras.active.position.clone();
    for (let frame = 0; frame < 30; frame++) {
      rig.run(1 / 120, 120);
      const now = rig.world.cameras.active.position.clone();
      expect(now.distanceTo(was)).toBeGreaterThan(0);
      was = now;
    }
  });
});

describe('a player on a moving platform', () => {
  /** As `Slide`, but at the display's rate, as a script moving it in `onUpdate` does. */
  class SlideEachFrame extends Behaviour {
    override onUpdate(delta: number) {
      if (this.time > 0.5) this.transform.position.x += 2 * delta;
    }
  }

  it('is carried by it, standing', async () => {
    const moving = platform();
    const walker = player([0, 1, 0]);
    const rig = await physicsRig([moving, walker]);

    rig.run(0.5);
    const landed = rig.solved(walker.entity.id).position;
    rig.run(1);

    // 2 m less a tick: Rapier carries a character by its platform's last step.
    const carried = rig.solved(walker.entity.id).position;
    expect(carried.x - landed.x).toBeGreaterThan(1.9);
    expect(Math.abs(carried.y - landed.y)).toBeLessThan(0.05);
  });

  it('is carried by it at 120 Hz, moved a frame at a time', async () => {
    // Rapier's controller dropped the platform's carry on a tick in four, and the
    // player slid off the back of a platform its script moved in `onUpdate`.
    const moving = platform(SlideEachFrame);
    const walker = player([0, 1, 0]);
    const rig = await physicsRig([moving, walker]);

    rig.run(0.5, 120);
    const landed = rig.solved(walker.entity.id).position;
    rig.run(1, 120);

    const carried = rig.solved(walker.entity.id).position;
    expect(carried.x - landed.x).toBeGreaterThan(1.9);
    expect(Math.abs(carried.y - landed.y)).toBeLessThan(0.05);
  });
});

describe('a player put elsewhere', () => {
  /** On its 30th tick, puts its entity at (5, 1, 0). */
  class Respawn extends Behaviour {
    private ticks = 0;

    override onFixedUpdate() {
      this.ticks += 1;
      if (this.ticks === 30) this.transform.position.set(5, 1, 0);
    }
  }

  it('by its script, is there', async () => {
    const walker = withScript(player([0, 1, 0]), Respawn);
    const rig = await physicsRig([ground(), walker]);

    rig.run(0.4);
    const settled = rig.solved(walker.entity.id).position;
    rig.run(0.6);

    const { position } = rig.solved(walker.entity.id);
    expect(Math.abs(position.x - 5)).toBeLessThan(1e-3);
    expect(Math.abs(rig.drawn(walker.entity.id).position.x - 5)).toBeLessThan(0.05);
    expect(Math.abs(position.y - settled.y)).toBeLessThan(0.05);
  });

  it('by a teleport, is there, walking', async () => {
    const walker = player([0, 1, 0]);
    const rig = await physicsRig([ground(), walker]);
    const id = walker.entity.id;
    rig.run(0.5);
    const settled = rig.solved(id).position;
    rig.press('KeyW');
    rig.run(0.2);

    rig.body(id).teleport({ x: 5, y: settled.y, z: settled.z });
    rig.run(1 / 60);

    const { position } = rig.solved(id);
    expect(Math.abs(position.x - 5)).toBeLessThan(1e-3);
    expect(Math.abs(position.y - settled.y)).toBeLessThan(0.05);
  });
});

describe('what hears a player', () => {
  it('the player walking through a trigger is heard by it, and hears it, once in and once out', async () => {
    const floor = ground();
    const zone = sensor([0, 1, -3], [2, 2, 2]);
    const walker = player([0, 1, 0]);
    const rig = await physicsRig([floor, zone, walker]);

    rig.run(0.5);
    rig.press('KeyW');
    rig.run(1.5);

    expect(said(rig, zone)).toEqual([
      ['onTriggerEnter', walker.entity.id],
      ['onTriggerExit', walker.entity.id],
    ]);
    expect(said(rig, walker)).toEqual([
      ['onTriggerEnter', zone.entity.id],
      ['onTriggerExit', zone.entity.id],
    ]);
    // A standing character touches nothing: its controller keeps a gap.
    expect(said(rig, floor)).toEqual([]);
  });

  it('a ball rolling into a standing player is heard by both', async () => {
    const walker = player([0, 1, 0]);
    const ball = withBody('sphere', [0, 0.5, -3], { interpolate: false });
    const rig = await physicsRig([ground(), walker, ball]);

    rig.run(0.5);
    rig.body(ball.entity.id).linearVelocity = { x: 0, y: 0, z: 4 };
    rig.run(1.5);

    expect(said(rig, walker)).toContainEqual(['onCollisionEnter', ball.entity.id]);
    expect(said(rig, ball)).toContainEqual(['onCollisionEnter', walker.entity.id]);
  });

  it('a ball the player walks into is heard by neither', async () => {
    // The character's controller keeps a gap and pushes by impulses: the two
    // never touch.
    const ball = withBody('sphere', [0, 0.5, -2], { interpolate: false });
    const walker = player([0, 1, 0]);
    const rig = await physicsRig([ground(), ball, walker]);

    rig.run(0.5);
    rig.press('KeyW');
    rig.run(1.5);

    expect(rig.solved(ball.entity.id).position.z).toBeLessThan(-3);
    expect(said(rig, walker)).toEqual([]);
    expect(said(rig, ball).filter(([, other]) => other === walker.entity.id)).toEqual([]);
  });

  it("a script on the player hears the trigger it walks through, and the trigger's script hears the player", async () => {
    const { Log, heardBy } = recording();
    const walker = withScript(player([0, 1, 0]), Log);
    const zone = withScript(sensor([0, 1, -3], [2, 2, 2]), Log);
    const rig = await physicsRig([ground(), zone, walker]);

    rig.run(0.5);
    rig.press('KeyW');
    rig.run(1.5);

    expect(heardBy(walker)).toEqual([
      ['onTriggerEnter', zone.entity.id],
      ['onTriggerExit', zone.entity.id],
    ]);
    expect(heardBy(zone)).toEqual([
      ['onTriggerEnter', walker.entity.id],
      ['onTriggerExit', walker.entity.id],
    ]);
  });
});
