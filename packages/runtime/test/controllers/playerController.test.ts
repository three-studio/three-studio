import {
  colliderType,
  createColliderShape,
  createEntity,
  fixedId,
  physicsLayers,
  playerControllerType,
  renderingBatching,
  rigidbodyType,
  type ColliderComponent,
  type PlayerControllerComponent,
  type SceneDoc,
  type Vec3,
} from '@three-studio/core';
import { Euler, Object3D } from 'three/webgpu';
import { afterEach, describe, expect, it } from 'vitest';
import { sceneWith, settingsWith } from '../../../core/test/fixtures';
import { AssetCache } from '../../src/assets/AssetCache';
import { NULL_ASSET_RESOLVER } from '../../src/assets/AssetResolver';
import { PlayerController } from '../../src/controllers/PlayerController';
import { LOOK_AXIS, MOVE_AXIS, type TouchHold } from '../../src/controllers/touch';
import { PhysicsWorld } from '../../src/physics/PhysicsWorld';
import { SceneBinder } from '../../src/SceneBinder';
import type { Input } from '../../src/input/Input';
import { builtInRegistries } from '../registries';
import { CameraClaims } from '../../src/world/cameras';
import { SunService } from '../../src/world/sun';
import { StudioTime } from '../../src/time/StudioTime';

/*
 * The controller had no tests at all, and the two defects below were both
 * found by reading rather than by running — which is the whole argument for
 * this file existing.
 *
 * It is the first test in the project to start a physics world. Rapier's
 * `-compat` build inlines its WebAssembly, so `RAPIER.init()` resolves under
 * plain Node in well under a tenth of a second and needs nothing served. What
 * must never appear here, as in `sceneBinder.test.ts`, is a `WebGPURenderer`.
 */

const STEP = 1 / 60;

/**
 * Where a character is dropped from, a hand's width above the floor.
 *
 * **Not** flush with it. A capsule whose bottom starts exactly on `y = 0` is
 * pushed into the floor by `GROUNDED_STICK` faster than the solver lifts it
 * back out — which is the hazard that constant's own comment warns about — and
 * a shape that has penetrated is one Rapier will not move sideways at all. The
 * symptom is a character that takes a single step and then stands still, at
 * every speed above a walk, with nothing reported. Landing from just above is
 * both what a real scene does and what leaves the capsule resting on the
 * surface, 0.02 m up, where the controller keeps it.
 */
const STANDING_Y = 1;

/** A capsule 1.70 m tall, so its centre — the entity's origin — is 0.85 m up. */
function personCapsule(): ColliderComponent {
  return {
    ...colliderType.create(),
    shape: { ...createColliderShape('capsule'), radius: 0.3, height: 1.7 },
  };
}

/**
 * `Input` binds to `window`, `document` and a DOM element, none of which exist
 * here. The controller reads this much of it and nothing else, so this declares
 * exactly that — the same narrow-shape trick `KeyEventLike` and
 * `AudioContextLike` use elsewhere in this package.
 *
 * `move` and `look` are what the on-screen sticks would be setting on its
 * virtual axes, and `sticksShown` whether they are up. They are plain fields a
 * test writes to, because `TouchControls` cannot exist here: nipplejs touches
 * `window` while it is being imported, which is the reason it is imported
 * dynamically at all.
 */
interface StubInput {
  down: Set<string>;
  pointerLocked: boolean;
  move: { x: number; y: number };
  look: { x: number; y: number };
  sticksShown: boolean;
  isDown(code: string): boolean;
  anyDown(codes: readonly string[]): boolean;
  consumeMouseDelta<T extends { x: number; y: number }>(target: T): T;
  consumeWheel(): number;
  axis(name: string): { x: number; y: number };
}

function stubInput(): StubInput {
  const down = new Set<string>();
  const stub: StubInput = {
    down,
    pointerLocked: false,
    move: { x: 0, y: 0 },
    look: { x: 0, y: 0 },
    sticksShown: false,
    isDown: (code) => down.has(code),
    anyDown: (codes) => codes.some((code) => down.has(code)),
    consumeMouseDelta: (target) => {
      target.x = 0;
      target.y = 0;
      return target;
    },
    consumeWheel: () => 0,
    axis: (name) => (name === MOVE_AXIS ? stub.move : name === LOOK_AXIS ? stub.look : { x: 0, y: 0 }),
  };
  return stub;
}

/** The sticks' hold, shown as the stub says. */
function holdOf(stub: StubInput): () => TouchHold {
  return () => ({
    get shown() {
      return stub.sticksShown;
    },
    dispose() {},
  });
}

/** The stub, as the controller takes it: the one place it stands in for the real thing. */
function asInput(stub: StubInput): Input {
  return stub as unknown as Input;
}

interface Rig {
  controller: PlayerController;
  object: Object3D;
  input: StubInput;
  /** Runs whole display frames, each carrying exactly one physics step. */
  run(seconds: number, onFrame?: () => void): void;
}

const live: { dispose(): void }[] = [];
afterEach(() => {
  while (live.length > 0) live.pop()?.dispose();
});

/**
 * A player standing in a world with a floor at `y = 0`.
 *
 * Everything real: a scene document, a bound scene graph, a Rapier world and
 * the controller the world would build. The point of not faking the physics is
 * that the defect being pinned is *which* gravity reaches the character, and a
 * fake would have to answer that question itself.
 */
async function rigWith(gravity: Vec3, startY: number): Promise<Rig> {
  // Nothing but a collider: `describeCollider` reads a box's size from the
  // component, so the floor needs no geometry to stand on. Wide enough that
  // a character walking at full speed for a second is still on it — a metre of
  // floor would have turned every movement test into a fall.
  const ground = createEntity('Ground', [
    { ...colliderType.create(), shape: { ...createColliderShape('box'), size: [40, 1, 40] } },
  ]);
  ground.entity.transform.position = [0, -0.5, 0];

  const player = createEntity('Player', [
    playerControllerType.create(),
    personCapsule(),
    // What `addComponentWithDependencies` gives a player: the controller writes
    // the transform, so the body must not be solved for.
    { ...rigidbodyType.create(), bodyType: 'kinematicPosition' as const },
  ]);
  player.entity.transform.position = [0, startY, 0];

  const scene: SceneDoc = sceneWith([ground, player]);
  const registries = builtInRegistries();
  const binder = new SceneBinder({
    time: new StudioTime(),
    cameras: new CameraClaims(),
    sun: new SunService(),
    registries,
    assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
    settings: settingsWith([renderingBatching, false]),
  });
  binder.sync(scene);
  live.push(binder);

  const physics = await PhysicsWorld.create(
    { gravity, layers: physicsLayers.default, fixedStep: STEP },
    {
      scene,
      objects: binder,
      handleOf: () => {
        throw new Error('A player asks for no entity.');
      },
    },
  );
  // Handed every component, as a world's first pass hands it those it mounts.
  for (const template of [ground, player]) {
    for (const component of template.components) physics.mount(template.entity.id, component);
  }
  physics.settle();
  physics.start();
  live.push(physics);

  const object = binder.getObject(player.entity.id);
  if (!object) throw new Error('the player was not bound');

  const input = stubInput();
  const controller = new PlayerController(
    player.components[0] as PlayerControllerComponent,
    object,
    asInput(input),
    physics,
    player.entity.id,
    personCapsule(),
    holdOf(input),
  );
  // As the world starts its behaviours: the controller holds the sticks from here.
  controller.start();

  return {
    controller,
    object,
    input,
    run(seconds, onFrame) {
      for (let frame = 0; frame < Math.round(seconds / STEP); frame++) {
        // One tick a frame, as a world whose frames are its step runs them: the
        // controller commands the body, then the tick moves it.
        controller.update(STEP);
        controller.fixedUpdate(STEP);
        physics.tick();
        // The world writes the player's entity, as it writes every body it
        // drives: a frame of one step ends with nothing left of the next.
        physics.writeBack(0);
        controller.postUpdate();
        onFrame?.();
      }
    },
  };
}

describe('PlayerController falls at the world it is in', () => {
  /** How far the character drops in one second of free fall, started high up. */
  async function dropIn(gravity: number): Promise<number> {
    const rig = await rigWith([0, gravity, 0], 50);
    const before = rig.object.position.y;
    rig.run(1);
    return before - rig.object.position.y;
  }

  it('scales the fall with the project gravity instead of assuming Earth', async () => {
    // The defect: `const GRAVITY = 9.81` was written into the controller while
    // every other body in the scene read the project's `physics.gravity`. Changing a
    // project's gravity moved everything except the player.
    //
    // Asserted as a ratio rather than a closed form because the integration is
    // Euler and discrete: what has to hold is that the fall is *linear in the
    // world's gravity*, which is exactly what a hard-coded constant breaks —
    // with the bug these two numbers are identical.
    const mars = await dropIn(-3.71);
    const earth = await dropIn(-9.81);

    expect(mars / earth).toBeCloseTo(3.71 / 9.81, 3);
    expect(mars).toBeLessThan(earth);
  });

  /**
   * Jumps, and reports the flight: how high above the resting height it got,
   * and for how many frames it was clear of the floor.
   */
  async function jumpIn(gravity: number): Promise<{ apex: number; airborne: number }> {
    const rig = await rigWith([0, gravity, 0], STANDING_Y);
    rig.run(0.5); // Land and settle, so the jump is allowed at all.

    const resting = rig.object.position.y;
    rig.input.down.add('Space');

    let apex = 0;
    let airborne = 0;
    rig.run(1.5, () => {
      const height = rig.object.position.y - resting;
      apex = Math.max(apex, height);
      if (height > 0.1) airborne += 1;
      // Held for one frame only: the controller latches the request, and a key
      // left down would jump again the moment it landed.
      rig.input.down.delete('Space');
    });
    return { apex, airborne };
  }

  it('leaves the ground, rather than hopping for a single step', async () => {
    // Rapier answers `computedGrounded()` from the contact its solve began
    // with, so the frame a jump is issued comes back grounded however far up
    // the movement went. The tick after that used to see `grounded`, overwrite
    // the jump velocity with the downward stick, and let snap-to-ground pull
    // the character straight back: a 1.2 m jump reached 0.0497 m — one step of
    // the initial velocity, and nothing more.
    const { apex, airborne } = await jumpIn(-9.81);

    expect(apex).toBeGreaterThan(1);
    // The measure that a one-step hop cannot fake, whatever the numbers.
    expect(airborne).toBeGreaterThan(20);
  });

  it('still reaches the configured jump height on another planet', async () => {
    // `v = sqrt(2gh)` makes the apex `h` whatever `g` is — provided the `g` in
    // the impulse is the `g` in the fall. With the hard-coded constant it was
    // not, and a 1.2 m jump on Mars would carry to nearly 3.2 m.
    const { apex } = await jumpIn(-3.71);

    expect(apex).toBeCloseTo(playerControllerType.create().jumpHeight, 1);
  });

  for (const [name, gravity] of [
    ['weightless', 0],
    ['pulling upward', 9.81],
  ] as const) {
    it(`jumps to nowhere rather than to NaN when the world is ${name}`, async () => {
      // `Math.sqrt(2gh)` with a `g` that does not pull down is `NaN`, and a
      // `NaN` reaching `setNextKinematicTranslation` teleports the body out of
      // the world with nothing reported anywhere. Clamping at zero is the
      // honest answer: with no downward pull there is no height to jump to.
      const rig = await rigWith([0, gravity, 0], 0.85);
      rig.run(0.25);
      rig.input.down.add('Space');
      rig.run(0.5);

      expect(Number.isFinite(rig.object.position.y)).toBe(true);
      expect(Number.isFinite(rig.controller.camera.position.y)).toBe(true);
    });
  }
});

describe('PlayerController places the eye above the feet', () => {
  /** No physics: the camera is placed from the transform and the collider. */
  function eyeAbove(groundY: number, eyeHeight: number, collider?: ColliderComponent): number {
    const object = new Object3D();
    object.position.set(0, groundY, 0);
    const component = { ...playerControllerType.create(), eyeHeight };
    const id = fixedId('entity', 'player');
    const controller = new PlayerController(component, object, asInput(stubInput()), null, id, collider, holdOf(stubInput()));
    controller.postUpdate();
    return controller.camera.position.y;
  }

  it('measures from the bottom of the capsule, not from the entity origin', () => {
    // The origin is the capsule's middle — physics centres a shape on its body
    // — so an entity standing on `y = 0` has its origin at 0.85. Asking for an
    // eye at 1.65 used to put the camera at 2.50.
    expect(eyeAbove(0.85, 1.65, personCapsule())).toBeCloseTo(1.65, 6);
  });

  it('measures a box from its half extent', () => {
    // The shape a bare entity used to be given, and the reason the default
    // player's eye sat at 2.2 m on a character one metre tall.
    const box: ColliderComponent = { ...colliderType.create() };
    expect(eyeAbove(0.5, 1.6, box)).toBeCloseTo(1.6, 6);
  });

  it('puts the eye at its eye height above the origin for a capsule centred at its feet', () => {
    // Unity's Center: the capsule stands on the origin, which is then the feet.
    const standing = personCapsule();
    if (standing.shape.kind !== 'capsule') throw new Error('not a capsule');
    standing.shape = { ...standing.shape, center: [0, 0.85, 0] };
    expect(eyeAbove(0, 1.6, standing)).toBeCloseTo(1.6, 6);
  });

  it('treats the origin as the feet when there is no collider', () => {
    // Fly mode, and an entity nobody gave a shape: with nothing centred on the
    // origin, the origin is already the reference.
    expect(eyeAbove(0, 1.6)).toBeCloseTo(1.6, 6);
  });

  it('takes the field of view from the component, and follows it', () => {
    const object = new Object3D();
    const component = { ...playerControllerType.create(), fov: 85 };
    const id = fixedId('entity', 'player');
    const controller = new PlayerController(component, object, asInput(stubInput()), null, id, undefined, holdOf(stubInput()));

    expect(controller.camera.fov).toBe(85);

    component.fov = 60;
    controller.postUpdate();
    expect(controller.camera.fov).toBe(60);
  });
});

/*
 * The on-screen sticks, seen from the side the controller reads them.
 *
 * `TouchControls` itself is not here and cannot be: nipplejs builds its factory
 * while the module is evaluated and that constructor touches `window`, so
 * importing it under Node throws. What is testable is the whole of what the
 * controller does with two numbers, which is the part that decides how the game
 * feels — and `touchMath.test.ts` covers the arithmetic that produces them.
 */
describe('PlayerController driven by the sticks', () => {
  /** Ground covered in a second, starting from rest on the floor. */
  async function walkedWith(
    stick: { x: number; y: number },
    keys: readonly string[] = [],
  ): Promise<number> {
    const rig = await rigWith([0, -9.81, 0], STANDING_Y);
    rig.run(0.5); // Land and settle, so the first frames are not a fall.

    const from = { x: rig.object.position.x, z: rig.object.position.z };
    rig.input.sticksShown = true;
    rig.input.move = stick;
    for (const key of keys) rig.input.down.add(key);
    rig.run(1);

    return Math.hypot(rig.object.position.x - from.x, rig.object.position.z - from.z);
  }

  it('walks at the fraction of the speed the stick is asking for', async () => {
    // The whole point of not normalising the stick: a thumb held halfway is a
    // walk, not a run at half the frame rate. Asserted as a ratio because the
    // solver shaves a little off both, and the ratio is what has to hold.
    const full = await walkedWith({ x: 0, y: 1 });
    const part = await walkedWith({ x: 0, y: 0.4 });

    expect(part / full).toBeCloseTo(0.4, 1);
  });

  it('lets the stick overrule the keyboard rather than summing with it', async () => {
    // A hybrid machine has both. Adding them would let a player hold W with a
    // thumb on the stick and walk at 1.7× — found by whoever speedruns the
    // level, not by whoever wrote this.
    const forwardOnly = await walkedWith({ x: 0, y: 1 });
    const contradicted = await walkedWith({ x: 0, y: 1 }, ['KeyS']);

    expect(contradicted).toBeCloseTo(forwardOnly, 1);
  });

  it('turns the camera at the look speed, with no pointer lock anywhere', async () => {
    /*
     * The guard used to be `if (!input.pointerLocked) return`, and there is no
     * pointer lock on a phone: the camera was welded in place with a stick
     * under the thumb doing nothing at all.
     *
     * A stick is a **rate**, so a second at full deflection is exactly
     * `touchLookSpeed` radians — which is also what says the term is integrated
     * over the frame rather than treated as a displacement.
     */
    const rig = await rigWith([0, -9.81, 0], STANDING_Y);
    rig.input.sticksShown = true;
    rig.input.look = { x: 1, y: 0 };

    const before = yawOf(rig.controller);
    rig.run(1);

    const speed = playerControllerType.create().touchLookSpeed;
    expect(before - yawOf(rig.controller)).toBeCloseTo(speed, 1);
  });

  it('leaves the camera alone when the sticks are not up', async () => {
    // Without the sticks' half of the guard this would turn: the stub
    // reports a deflection whatever the state of the overlay.
    const rig = await rigWith([0, -9.81, 0], STANDING_Y);
    rig.input.look = { x: 1, y: 0 };

    const before = yawOf(rig.controller);
    rig.run(1);

    expect(yawOf(rig.controller)).toBeCloseTo(before, 6);
  });
});

/** The yaw the controller is holding, read back off the camera it places. */
function yawOf(controller: PlayerController): number {
  // The same order `placeCamera` writes with; the default XYZ would mix the
  // pitch into the number this asks for.
  return new Euler().setFromQuaternion(controller.camera.quaternion, 'YXZ').y;
}
