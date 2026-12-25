import { assertDefined, createEntity, noOverrides, type EntityTemplate } from '@three-studio/core';
import { Vector3 } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { sceneWith } from '../../../core/test/fixtures';
import { World } from '../../src/world/World';
import { AssetCache } from '../../src/assets/AssetCache';
import { NULL_ASSET_RESOLVER } from '../../src/assets/AssetResolver';
import type { BodyHandle, Collision } from '../../src/physics/PhysicsApi';
import { collisionsOf } from '../../src/physics/physicsOf';
import type { Entity } from '../../src/scripting/Entity';
import { Behaviour } from '../../src/scripting/ScriptHost';
import { worldScriptsOf } from '../../src/scripting/ScriptWorld';
import { builtInRegistries } from '../registries';
import {
  block,
  bundleOf,
  ground,
  nest,
  physicsRig,
  player,
  sensor,
  standInForTheBrowser,
  takeTheBrowserBack,
  withBody,
  withCollider,
  withScript,
} from './rig';
import { StudioTime } from '../../src/time/StudioTime';

/*
 * A script hears what its entity's colliders, and those of children riding its
 * body, start or stop touching: four hooks, run after the physics tick.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

interface Logged {
  readonly entity: string;
  readonly hook: string;
  readonly other: Entity;
  /** The body the other moves with, as the script reads it. */
  readonly body: BodyHandle | null;
}

/** A script that records each hook it hears, and the body the other moves with; what it recorded, in order. */
function recording() {
  const logged: Logged[] = [];
  class Log extends Behaviour {
    override onCollisionEnter(collision: Collision) {
      this.record('onCollisionEnter', collision.other);
    }

    override onCollisionExit(other: Entity) {
      this.record('onCollisionExit', other);
    }

    override onTriggerEnter(other: Entity) {
      this.record('onTriggerEnter', other);
    }

    override onTriggerExit(other: Entity) {
      this.record('onTriggerExit', other);
    }

    private record(hook: string, other: Entity) {
      logged.push({ entity: this.entity.id, hook, other, body: this.physics.body(other) });
    }
  }
  /** Each hook the template's `Log` heard, and whom from. */
  const heardBy = (template: EntityTemplate) =>
    logged.filter(({ entity }) => entity === template.entity.id).map(({ hook, other }) => [hook, other.id]);
  return { Log, logged, heardBy };
}

describe('a script hearing its colliders', () => {
  it("hears its ball land, and the floor's script kicks it back up", async () => {
    class Pad extends Behaviour {
      override onCollisionEnter(collision: Collision) {
        this.physics.body(collision.other)?.applyImpulse({ x: 0, y: 20, z: 0 });
      }
    }
    class Landing extends Behaviour {
      static heard: Collision | null = null;

      override onCollisionEnter(collision: Collision) {
        Landing.heard ??= collision;
      }
    }
    const floor = withScript(ground(), Pad);
    const ball = withScript(withBody('sphere', [0, 2, 0], { mass: 2, interpolate: false }), Landing);
    const rig = await physicsRig([floor, ball]);

    for (let frame = 0; frame < 60 && !Landing.heard; frame++) rig.run(1 / 60);
    const heard = Landing.heard;
    if (!heard) throw new Error('The ball never heard itself land.');
    expect(heard.other.id).toBe(floor.entity.id);
    const { x, y, z } = heard.normal;
    expect(new Vector3(x, y, z).distanceTo(new Vector3(0, 1, 0))).toBeLessThan(1e-6);
    expect(heard.impulse).toBeGreaterThan(10);

    // The kick acted at once, after the tick it landed in: a frame later the
    // ball rises at 20 N·s on 2 kg, less a tick of gravity.
    rig.run(1 / 60);
    expect(Math.abs(rig.body(ball.entity.id).linearVelocity.y - (10 - 9.81 / 60))).toBeLessThan(1e-3);
  });

  it("a script on a child hears its collider, and its body's script hears it too, once", async () => {
    const { Log, logged, heardBy } = recording();
    const cart = withScript(withBody('box', [0, 3, 0], { lockRotation: { x: true, y: true, z: true } }), Log);
    const wheel = withScript(withCollider('sphere', [0, -1.5, 0]), Log);
    nest(cart, wheel);
    const floor = withScript(ground(), Log);
    const rig = await physicsRig([cart, wheel, floor]);

    rig.run(2);

    expect(heardBy(wheel)).toEqual([['onCollisionEnter', floor.entity.id]]);
    expect(heardBy(cart)).toEqual([['onCollisionEnter', floor.entity.id]]);
    expect(heardBy(floor)).toEqual([['onCollisionEnter', wheel.entity.id]]);
    // The floor's `this.physics` names the body the wheel moves with: its cart's.
    const fromFloor = logged.find(({ entity }) => entity === floor.entity.id);
    expect(fromFloor?.body).toBe(rig.body(cart.entity.id));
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

  it('is given the other side as the entity the world gives by its id, in each hook, and its body by either', async () => {
    const seen = new Map<string, boolean>();
    class Bounces extends Behaviour {
      override onCollisionEnter({ other }: Collision) {
        this.met('onCollisionEnter', other);
        this.body.applyImpulse({ x: 0, y: 12, z: 0 });
      }
      override onCollisionExit(other: Entity) {
        this.met('onCollisionExit', other);
      }
      override onTriggerEnter(other: Entity) {
        this.met('onTriggerEnter', other);
      }
      override onTriggerExit(other: Entity) {
        this.met('onTriggerExit', other);
      }
      private met(hook: string, other: Entity) {
        const body = this.physics.body(other);
        seen.set(`${hook} ${other.name}`, other === this.world.entity(other.id) && body !== null && body === this.physics.body(other.id));
      }
    }
    const ball = withScript(withBody('sphere', [0, 4, 0], { interpolate: false }), Bounces);
    const rig = await physicsRig([ground(), sensor([0, 2, 0], [2, 0.5, 2]), ball]);

    rig.run(2);

    expect([...seen].sort()).toEqual([
      ['onCollisionEnter Ground', true],
      ['onCollisionExit Ground', true],
      ['onTriggerEnter Sensor', true],
      ['onTriggerExit Sensor', true],
    ]);
  });

  it('is still told whom it met by one that destroys itself as they touch, gone by then, and hears it leave', async () => {
    class Bullet extends Behaviour {
      override onCollisionEnter() {
        this.entity.destroy();
      }
    }
    const { Log, logged, heardBy } = recording();
    const target = withScript(block([0, 1, -5], [2, 2, 1]), Log);
    const bullet = withScript(withBody('sphere', [0, 1, 0], { gravityScale: 0, interpolate: false }), Bullet);
    const rig = await physicsRig([target, bullet]);
    rig.body(bullet.entity.id).linearVelocity = { x: 0, y: 0, z: -10 };

    rig.run(1);

    expect(heardBy(target)).toEqual([
      ['onCollisionEnter', bullet.entity.id],
      ['onCollisionExit', bullet.entity.id],
    ]);
    const [entered, left] = logged;
    // The one handle both times, which the script that kept it can still log.
    expect(left?.other).toBe(entered?.other);
    expect([left?.other.name, left?.other.alive, left?.body]).toEqual(['Sphere', false, null]);
  });

  it('is what a touch is told to: a side nobody listens on is made nothing', async () => {
    const rig = await physicsRig([ground(), withBody('sphere', [0, 1, 0]), withBody('box', [3, 1, 0])]);
    const handle = vi.spyOn(assertDefined(worldScriptsOf(rig.world), 'the scripts'), 'handle');
    const publish = vi.spyOn(assertDefined(collisionsOf(rig.world), 'the channel'), 'publish');

    rig.run(1);

    expect(handle).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('a hook that throws disables its script and says so', async () => {
    class Throws extends Behaviour {
      static exited = false;

      override onTriggerEnter() {
        throw new Error('the zone broke');
      }

      override onTriggerExit() {
        Throws.exited = true;
      }
    }
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    onTestFinished(() => error.mockRestore());
    const zone = withScript(sensor([0, 4, 0], [2, 2, 2]), Throws);
    const rig = await physicsRig([zone, withBody('sphere', [0, 7, 0]), ground()]);

    rig.run(3);

    expect(rig.world.warnings.filter((line) => line.includes('failed in onTriggerEnter'))).toHaveLength(1);
    expect(Throws.exited).toBe(false);
  });

  it('a script listening on an entity with no Collider and no Rigid Body is told so, once', async () => {
    const { Log } = recording();
    class Quiet extends Behaviour {}
    const rig = await physicsRig([withScript(createEntity('Door'), Log), withScript(createEntity('Lamp'), Quiet)]);

    rig.run(0.1);

    const door = rig.world.warnings.filter((line) => line.includes('"Door"'));
    expect(door).toHaveLength(1);
    expect(door[0]).toContain('Collider');
    expect(rig.world.warnings.filter((line) => line.includes('Lamp'))).toEqual([]);
  });

  it('with no physics, a listening script is quiet', async () => {
    const { Log } = recording();
    // A host with no physics is about the host, not the scene: nothing to fix there.
    const door = withScript(createEntity('Door'), Log);
    const registries = builtInRegistries();
    const world = await World.play({
      time: new StudioTime(),
      document: sceneWith([door]),
      registries,
      scripts: bundleOf([door]),
      assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
      settings: noOverrides(),
    });
    onTestFinished(() => world.dispose());

    expect(world.warnings.filter((line) => line.includes('Door'))).toEqual([]);
  });
});
