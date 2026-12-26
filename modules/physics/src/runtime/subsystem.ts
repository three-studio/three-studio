import {
  documentsOf,
  fixedId,
  type AssetId,
  type ComponentDoc,
  type Disposable,
  type EntityId,
} from '@three-studio/core';
import {
  physicsGravity,
  physicsLayers,
  physicsMaterialKind,
  type PhysicsMaterialDef,
  type CollisionLayer,
} from '@three-studio/physics/core';
import {
  EntityChannel,
  handleOf,
  type Subsystem,
  type SubsystemDefinition,
  type Vec3Like,
  type World,
} from '@three-studio/runtime';
import { physicsSetupProblems } from './diagnostics';
import type { Touch } from './PhysicsApi';
import { providePhysics } from './physicsOf';
import { PhysicsWorld } from './PhysicsWorld';
import type { ColliderOwner, PhysicsEvent } from './types';

/**
 * A solver's world, stepped by the world's clock: handed each Rigid Body,
 * Collider and Joint as the world's document holds them, ticked once per fixed
 * step, drawn onto the entities once per frame, and heard through its
 * collision channel.
 */
export const physicsSubsystem: SubsystemDefinition = {
  id: fixedId('subsystem', 'physics'),
  order: 20,
  // A tick after the behaviours' fixed hooks, which command the bodies for it;
  // the bodies drawn before their late hooks, which place a camera on a body
  // where it ended the frame.
  phases: { fixed: 100, lateUpdate: -100 },
  mounts: ['rigidbody', 'collider', 'joint'],
  create(world) {
    const { settings } = world.options;
    const layers = settings.get(physicsLayers);
    const materials = documentsOf(world.libraries, physicsMaterialKind);
    // Nothing is built at creation. A collider derived from a model is built
    // again when the model lands, and a scene starts only once every model it
    // draws has (`LoadedScene.ready`): built from the empty group a glTF hangs
    // from before it arrives, an imported level was a box the player fell
    // straight past.
    const physics = new PhysicsWorld({ gravity: settings.get(physicsGravity), layers, fixedStep: world.fixedStep }, {
      scene: world.document,
      objects: world.binder,
      materials,
      assetValues: (assetId) => world.assetValues(assetId),
      handleOf: (record, object) => handleOf(world, record, object),
    });
    return new PhysicsSubsystem(world, physics, layers, materials);
  },
};

class PhysicsSubsystem implements Subsystem {
  private readonly collisions = new EntityChannel<Touch>();
  private readonly provided: Disposable;

  constructor(
    private readonly world: World,
    private readonly physics: PhysicsWorld,
    private readonly layers: readonly CollisionLayer[],
    private readonly materials: ReadonlyMap<AssetId, PhysicsMaterialDef>,
  ) {
    this.provided = providePhysics(world, physics, this.collisions);
  }

  prepare(): Promise<void> {
    return this.physics.prepare();
  }

  /**
   * One tick, then what it heard: after the tick it happened in, and before
   * the next one's fixed hooks, as Unity runs its collision messages.
   */
  fixed(): void {
    const events = this.physics.tick();
    for (let i = 0; i < events.length; i += 1) {
      const event = events[i];
      if (event === undefined) continue;
      this.tell(event, event.a, event.b, 1);
      this.tell(event, event.b, event.a, -1);
    }
  }

  lateUpdate(): void {
    this.physics.writeBack(this.world.fixedAlpha);
  }

  mount(entityId: EntityId, component: ComponentDoc): void {
    this.physics.mount(entityId, component);
  }

  patch(entityId: EntityId, previous: ComponentDoc, next: ComponentDoc): void {
    this.physics.patch(entityId, previous, next);
  }

  unmount(entityId: EntityId, component: ComponentDoc): void {
    this.physics.unmount(entityId, component);
  }

  settle(entities: ReadonlySet<EntityId>): void {
    this.physics.settle();
    this.physics.redrawn(entities);
  }

  start(): void {
    this.physics.start();
  }

  diagnose(): readonly string[] {
    return physicsSetupProblems({
      scene: this.world.document,
      layers: this.layers,
      materials: this.materials,
      binder: this.world.binder,
      // Asked once the world is built, so every listener has begun.
      listening: this.collisions.listenedEntities(),
    });
  }

  dispose(): void {
    this.provided.dispose();
    this.physics.dispose();
  }

  /**
   * One side of an event, told to its collider's entity, then to its body's
   * when that is another: a cart hears its wheels, and a wheel listened on
   * for itself hears itself. `met` is whose the other side's collider is, and
   * `sign` turns the contact's normal, which pushes `a`, into the one that
   * pushes this side.
   *
   * A side nobody listens on is made nothing: most of what touches in a level
   * is scenery.
   *
   * Unguarded: whoever listens guards what it runs, as a script's behaviour
   * guards its hooks.
   */
  private tell(event: PhysicsEvent, side: ColliderOwner, met: ColliderOwner, sign: 1 | -1): void {
    const { id } = side.entity;
    const riding = side.body !== id;
    if (!this.collisions.isListened(id) && !(riding && this.collisions.isListened(side.body))) return;
    const other = handleOf(this.world, met.entity, met.object);
    const touch: Touch =
      event.kind === 'collisionEnter'
        ? {
            kind: 'collisionEnter',
            collision: {
              other,
              point: event.contact.point,
              normal: scaled(event.contact.normal, sign),
              impulse: event.contact.impulse,
            },
          }
        : { kind: event.kind, other };
    this.collisions.publish(id, touch);
    if (riding) this.collisions.publish(side.body, touch);
  }
}

function scaled(vector: Readonly<Vec3Like>, by: number): Vec3Like {
  return { x: by * vector.x, y: by * vector.y, z: by * vector.z };
}
