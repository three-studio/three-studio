import { assertDefined, createEntity, fixedId, type EntityId, type EntityTemplate } from '@three-studio/core';
import { colliderType, createJointMotion, rigidBodyType } from '@three-studio/physics/core';
import { physicsOf, type Collision } from '@three-studio/physics/runtime';
import { createGeometry, createMeshComponent, modelType, renderingBatching } from '@three-studio/render3d/core';
import { AssetCache, Behaviour, StudioTime, World } from '@three-studio/runtime';
import { BoxGeometry, Mesh } from 'three/webgpu';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { sceneWith, settingsWith } from '../../../packages/core/test/fixtures';
import { MODEL_FILES, stubModels } from '../../render3d/test/modelFiles';
import { physicsStats } from '../src/runtime/physicsOf';
import { Solver, SolverBody } from '../src/runtime/rapier';
import { SolverCollider } from '../src/runtime/rapier/collider';
import { gameRegistries } from './registries';
import {
  block,
  colliderOf,
  componentOf,
  earOnEachCollider,
  ground,
  nest,
  physicsRigOn,
  recording,
  sensor,
  standInForTheBrowser,
  takeTheBrowserBack,
  withBody,
  withCollider,
  withJoint,
  withScript,
} from './rig';

/*
 * Physics is handed what the running game's document holds one component at a
 * time: a Rigid Body, a Collider or a Joint spawned, put, deleted or destroyed
 * while the game runs is built, or given back, at the world's next pass — and a
 * scene built at once is the scene built one entity per pass.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

afterEach(() => {
  vi.restoreAllMocks();
});

// An Ear on every Collider, in registries of this file's own.
const registries = gameRegistries();
const { heard, said } = earOnEachCollider(registries);
const physicsRig = physicsRigOn(registries);

const STEP = 1 / 60;
const DOWN = { x: 0, y: -1, z: 0 };

const LOW = fixedId('entity', 'low');
const MIDDLE = fixedId('entity', 'middle');
const HIGH = fixedId('entity', 'high');
const CART = fixedId('entity', 'cart');
const SKID = fixedId('entity', 'skid');
const PENDULUM = fixedId('entity', 'pendulum');

/** The template under a fixed id, so that two worlds built from two copies of a scene name it alike. */
function named(template: EntityTemplate, entityId: EntityId): EntityTemplate {
  template.entity.id = entityId;
  return template;
}

/**
 * A stack of three boxes on the ground, a cart standing on a skid it carries
 * on a child entity, and a pendulum hinged to the world: made afresh at each
 * call, each entity with the one it hangs under.
 */
function contraption(): { readonly template: EntityTemplate; readonly parent: EntityId | null }[] {
  const pendulum = withJoint(named(withBody('box', [-3, 2, 0], { interpolate: false, linearDamping: 2 }), PENDULUM), {
    anchor: [-1, 0, 0],
    motion: { ...createJointMotion('hinge'), axis: [0, 0, 1] },
  });
  return [
    { template: named(ground(), fixedId('entity', 'ground')), parent: null },
    { template: named(withBody('box', [0, 0.5, 0], { interpolate: false }), LOW), parent: null },
    { template: named(withBody('box', [0, 1.5, 0], { interpolate: false }), MIDDLE), parent: null },
    { template: named(withBody('box', [0, 2.5, 0], { interpolate: false }), HIGH), parent: null },
    { template: named(withBody('box', [4, 1.5, 0], { interpolate: false }), CART), parent: null },
    { template: named(withCollider('box', [0, -1, 0]), SKID), parent: CART },
    { template: pendulum, parent: null },
  ];
}

describe('a scene built one entity per pass', () => {
  it('is the scene built at once: the same bodies, colliders and joint, moving the same', async () => {
    const parts = contraption();
    const byId = new Map(parts.map(({ template }) => [template.entity.id, template]));
    for (const { template, parent } of parts) {
      const above = parent === null ? undefined : byId.get(parent);
      if (above) nest(above, template);
    }
    const whole = await physicsRig(parts.map(({ template }) => template));

    const piecemeal = await physicsRig([]);
    // Its solver asked for ahead, or its passes would wait for it and be one.
    await piecemeal.world.prepare(whole.world.document);
    for (const { template, parent } of contraption()) {
      piecemeal.world.spawn(template, parent);
      piecemeal.world.reconcile();
    }

    expect(physicsStats(piecemeal.world)).toEqual(physicsStats(whole.world));
    for (const entityId of [LOW, MIDDLE, HIGH, CART, PENDULUM]) {
      expect(Math.abs(piecemeal.body(entityId).mass - whole.body(entityId).mass)).toBeLessThan(1e-6);
    }
    whole.run(2);
    piecemeal.run(2);
    for (const entityId of [LOW, MIDDLE, HIGH, CART, PENDULUM]) {
      const built = whole.solved(entityId);
      const spawned = piecemeal.solved(entityId);
      expect(spawned.position.distanceTo(built.position)).toBeLessThan(1e-4);
      expect(spawned.quaternion.angleTo(built.quaternion)).toBeLessThan(1e-4);
    }
    // The skid rides the cart, and the cart stands on it.
    expect(physicsOf(piecemeal.world)?.body(SKID)).toBeNull();
    expect(Math.abs(piecemeal.solved(CART).position.y - 1.5)).toBeLessThan(0.01);
  });
});

describe('what a running game spawns, puts, deletes and destroys', () => {
  it('a box spawned while the game runs falls and lands, and its script hears it, as does the floor', async () => {
    const landings: string[] = [];
    class Lands extends Behaviour {
      override onCollisionEnter({ other }: Collision) {
        landings.push(other.id);
      }
    }
    const floor = ground();
    const box = withScript(withBody('box', [0, 2, 0], { interpolate: false }), Lands);
    const rig = await physicsRigOn(registries, { spawnable: [box] })([floor]);
    rig.run(0.5);

    expect(rig.world.spawn(box)).toBe(box.entity.id);
    rig.run(2);

    expect(Math.abs(rig.solved(box.entity.id).position.y - 0.5)).toBeLessThan(0.01);
    expect(landings).toEqual([floor.entity.id]);
    expect(said(rig, floor)).toEqual([['onCollisionEnter', box.entity.id]]);
  });

  it('a collider spawned under a moving body rides it, the body keeping its speed and its mass', async () => {
    const ball = withBody('sphere', [0, 5, 0], { mass: 2, gravityScale: 0, interpolate: false });
    const rig = await physicsRig([ball]);
    rig.body(ball.entity.id).linearVelocity = { x: 2, y: 0, z: 0 };
    rig.run(0.5);

    // A metre-wide box 2 m above the ball's centre, on a child with no body of its own.
    const lid = withCollider('box', [0, 2, 0]);
    rig.world.spawn(lid, ball.entity.id);
    rig.world.reconcile();

    const body = rig.body(ball.entity.id);
    expect(Math.abs(body.linearVelocity.x - 2)).toBeLessThan(1e-6);
    // Its Rigid Body's mass, shared with the lid by volume rather than added to.
    expect(Math.abs(body.mass - 2)).toBeLessThan(1e-6);
    expect(physicsOf(rig.world)?.body(lid.entity.id)).toBeNull();

    rig.run(1);
    const { x } = rig.solved(ball.entity.id).position;
    expect(x).toBeGreaterThan(2.5);
    const hit = physicsOf(rig.world)?.raycast({ x, y: 20, z: 0 }, DOWN, 30);
    expect(hit?.entity.id).toBe(lid.entity.id);
    expect(Math.abs((hit?.point.y ?? 0) - 7.5)).toBeLessThan(1e-3);
  });

  it('a Rigid Body put over children carrying colliders takes them from their fixed bodies; deleted, they get theirs back', async () => {
    const frame = createEntity('Frame', []);
    frame.entity.transform.position = [0, 3, 0];
    const left = withCollider('box', [-1, 0, 0]);
    const right = withCollider('box', [1, 0, 0]);
    const rig = await physicsRig([nest(frame, left, right), left, right]);
    const physics = assertDefined(physicsOf(rig.world), 'the world’s physics');
    // Level geometry: a fixed body each.
    expect(physics.body(left.entity.id)).not.toBeNull();
    expect(physics.body(frame.entity.id)).toBeNull();

    const rigidBody = { ...rigidBodyType.create(), interpolate: false };
    rig.world.putComponent(frame.entity.id, rigidBody);
    rig.run(0.5);

    expect(physics.body(left.entity.id)).toBeNull();
    expect(physics.body(right.entity.id)).toBeNull();
    expect(physicsStats(rig.world)).toMatchObject({ bodies: 1, colliders: 2 });
    expect(rig.solved(frame.entity.id).position.y).toBeLessThan(2);
    expect(rig.drawn(left.entity.id).position.y).toBeLessThan(2);

    rig.world.deleteComponent(frame.entity.id, rigidBody.id);
    rig.world.reconcile();
    const stopped = rig.drawn(left.entity.id).position;
    rig.run(0.5);

    expect(physics.body(frame.entity.id)).toBeNull();
    expect(physicsStats(rig.world)).toMatchObject({ bodies: 2, colliders: 2 });
    expect(rig.solved(left.entity.id).position.distanceTo(stopped)).toBeLessThan(1e-6);
    expect(rig.drawn(left.entity.id).position.distanceTo(stopped)).toBeLessThan(1e-6);
  });

  it('a body destroyed inside a trigger is heard leaving it once, after the next tick', async () => {
    const zone = sensor([0, 0, 0], [4, 4, 4]);
    const ball = withBody('sphere', [0, 0, 0], { gravityScale: 0 });
    const rig = await physicsRig([zone, ball]);
    rig.run(0.2);
    expect(said(rig, zone)).toEqual([['onTriggerEnter', ball.entity.id]]);

    rig.world.destroy(ball.entity.id);
    rig.world.reconcile();
    expect(said(rig, zone)).toHaveLength(1);
    rig.run(STEP);
    expect(said(rig, zone)).toEqual([
      ['onTriggerEnter', ball.entity.id],
      ['onTriggerExit', ball.entity.id],
    ]);

    rig.run(0.5);
    expect(said(rig, zone)).toHaveLength(2);
  });

  it('a body destroyed while it touches another is heard leaving by the other', async () => {
    const floor = ground();
    const ball = withBody('sphere', [0, 0.5, 0]);
    const rig = await physicsRig([floor, ball]);
    rig.run(0.5);
    for (const entity of [floor, ball]) heard(rig, entity).length = 0;

    rig.world.destroy(ball.entity.id);
    rig.run(0.5);

    expect(said(rig, floor)).toEqual([['onCollisionExit', ball.entity.id]]);
    expect(said(rig, ball)).toEqual([]);
  });

  it('a joint whose Connected Body is destroyed holds nothing, and its body falls', async () => {
    const hook = block([0, 3, 0], [0.2, 0.2, 0.2]);
    const box = withJoint(withBody('box', [0, 2, 0], { interpolate: false }), {
      anchor: [0, 1, 0],
      connectedEntityId: hook.entity.id,
      motion: { ...createJointMotion('hinge'), axis: [0, 0, 1] },
    });
    const rig = await physicsRig([hook, box]);
    const physics = assertDefined(physicsOf(rig.world), 'the world’s physics');
    rig.run(1);
    expect(physics.joint(box.entity.id)).not.toBeNull();
    expect(Math.abs(rig.solved(box.entity.id).position.y - 2)).toBeLessThan(0.01);

    rig.world.destroy(hook.entity.id);
    rig.world.reconcile();
    expect(physics.joint(box.entity.id)).toBeNull();
    rig.run(1);

    expect(rig.solved(box.entity.id).position.y).toBeLessThan(0);
  });

  it('a parent’s body made after its child’s is drawn before it, and the child is drawn at its own body', async () => {
    const arm = createEntity('Arm', []);
    arm.entity.transform.position = [0, 5, 0];
    const hand = withBody('box', [2, 0, 0], { gravityScale: 0, interpolate: false });
    const rig = await physicsRig([nest(arm, hand), hand]);
    rig.run(0.5);

    rig.world.putComponent(arm.entity.id, { ...rigidBodyType.create(), interpolate: false });
    rig.run(1);

    // The arm falls; the hand, on a body nothing moves, stays where it is.
    expect(rig.solved(arm.entity.id).position.y).toBeLessThan(2);
    expect(rig.drawn(hand.entity.id).position.distanceTo(rig.solved(hand.entity.id).position)).toBeLessThan(1e-6);
  });

  it('a parent and its child, each given another Rigid Body in one pass, are drawn parent first on their new ones', async () => {
    const weightless = () => ({ ...rigidBodyType.create(), gravityScale: 0, interpolate: false });
    const arm = withBody('box', [0, 5, 0], { interpolate: false });
    const lid = withCollider('box', [0, 2, 0]);
    const hand = withBody('box', [2, 0, 0], { gravityScale: 0, interpolate: false });
    const rig = await physicsRig([nest(arm, lid, hand), lid, hand]);
    rig.run(0.1);
    const old = [arm, hand].map((each) => rig.body(each.entity.id));

    // The child first, so that the parent's new body is made after it.
    const [falling, still] = [{ ...rigidBodyType.create(), interpolate: false }, weightless()];
    rig.world.deleteComponent(hand.entity.id, componentOf(hand, 'rigidBody').id);
    rig.world.putComponent(hand.entity.id, still);
    rig.world.deleteComponent(arm.entity.id, componentOf(arm, 'rigidBody').id);
    rig.world.putComponent(arm.entity.id, falling);
    rig.world.reconcile();

    expect(physicsStats(rig.world)).toMatchObject({ bodies: 2, rapierBodies: 2, rapierColliders: 3 });
    for (const body of old) expect(body.enabled).toBe(false);
    const { y } = rig.solved(arm.entity.id).position;
    rig.run(1);
    expect(rig.solved(arm.entity.id).position.y).toBeLessThan(y - 4);
    // The lid rides the arm's new body; the hand, on one nothing moves, stays where it is.
    expect(physicsOf(rig.world)?.body(lid.entity.id)).toBeNull();
    expect(rig.drawn(hand.entity.id).position.distanceTo(rig.solved(hand.entity.id).position)).toBeLessThan(1e-6);
  });

  it('a joint whose two bodies go together goes with them, and others hold on', async () => {
    const hanging = (x: number) => {
      const hook = block([x, 3, 0], [0.2, 0.2, 0.2]);
      const box = withJoint(withBody('box', [x, 2, 0], { interpolate: false }), {
        anchor: [0, 1, 0],
        connectedEntityId: hook.entity.id,
        motion: { ...createJointMotion('hinge'), axis: [0, 0, 1] },
      });
      return { hook, box };
    };
    const [going, staying] = [hanging(0), hanging(4)];
    const rig = await physicsRig([going.hook, going.box, staying.hook, staying.box]);
    const physics = assertDefined(physicsOf(rig.world), 'the world’s physics');
    rig.run(0.1);

    rig.world.destroy(going.hook.entity.id);
    rig.world.destroy(going.box.entity.id);
    const again = hanging(0);
    rig.world.spawn(again.hook);
    rig.world.spawn(again.box);
    rig.run(1);

    expect(physicsStats(rig.world)).toMatchObject({ bodies: 4, joints: 2, rapierBodies: 4, rapierJoints: 2 });
    for (const { box } of [staying, again]) {
      expect(physics.joint(box.entity.id)).not.toBeNull();
      expect(Math.abs(rig.solved(box.entity.id).position.y - 2)).toBeLessThan(0.01);
    }
  });

  it('a hundred boxes spawned then destroyed leave the world holding what it held', async () => {
    const rig = await physicsRig([ground()]);
    rig.run(0.1);
    const before = physicsStats(rig.world);

    const boxes = Array.from({ length: 100 }, (_, i) =>
      withBody('box', [(i % 10) * 1.5 - 7, 1 + Math.floor(i / 10) * 1.5, 0]),
    );
    for (const box of boxes) rig.world.spawn(box);
    rig.run(0.5);
    expect(physicsStats(rig.world)).toMatchObject({ bodies: 101, colliders: 101 });

    for (const box of boxes) rig.world.destroy(box.entity.id);
    rig.run(0.1);

    expect(physicsStats(rig.world)).toEqual(before);
  });
});

describe('a world whose last body leaves', () => {
  it('hears it leave, and steps no more until another comes', async () => {
    const { Log, heardBy } = recording();
    const zone = withScript(sensor([0, 0, 0], [4, 4, 4]), Log);
    const ball = withScript(withBody('sphere', [0, 0, 0], { gravityScale: 0 }), Log);
    const rig = await physicsRig([zone, ball]);
    rig.run(0.1);

    // The entities stay, and their scripts with them.
    for (const { entity, components } of [zone, ball]) {
      for (const { id, type } of components) {
        if (type === 'collider' || type === 'rigidBody') rig.world.deleteComponent(entity.id, id);
      }
    }
    rig.world.reconcile();
    const step = vi.spyOn(Solver.prototype, 'step');
    rig.run(1);

    expect(heardBy(zone)).toEqual([['onTriggerEnter', ball.entity.id], ['onTriggerExit', ball.entity.id]]);
    expect(heardBy(ball)).toEqual([['onTriggerEnter', zone.entity.id], ['onTriggerExit', zone.entity.id]]);
    expect(step).toHaveBeenCalledTimes(1);

    const late = withBody('box', [0, 5, 0]);
    rig.world.spawn(late);
    rig.run(0.5);
    expect(rig.solved(late.entity.id).position.y).toBeLessThan(4);
  });
});

describe('a mesh Collider of a primitive', () => {
  /** A box at the origin, its Collider built from the triangles it draws. */
  const solidBox = () => {
    const template = withCollider('box', [0, 0, 0]);
    colliderOf(template).shape = { kind: 'mesh', build: 'triangles' };
    return template;
  };
  const boxOf = (height: number) => ({ ...createGeometry('box'), height });
  /** The pass that builds it, then the tick that shows it to a query. */
  const BUILT = 2 * STEP;

  it('is the size a script gives the primitive, then the shape of the one put in its place', async () => {
    const box = solidBox();
    const { id } = box.entity;
    const mesh = componentOf(box, 'mesh');
    const rig = await physicsRig([box]);
    const top = () => physicsOf(rig.world)?.raycast({ x: 0.1, y: 9, z: 0.1 }, DOWN, 20)?.point.y;
    expect(top()).toBeCloseTo(0.5);

    rig.world.putComponent(id, { ...mesh, geometry: boxOf(5) });
    rig.run(BUILT);
    expect(top()).toBeCloseTo(2.5);

    // With nothing drawn it stands, as it does while a model loads again.
    rig.world.deleteComponent(id, mesh.id);
    rig.run(BUILT);
    expect(top()).toBeCloseTo(2.5);

    rig.world.putComponent(id, { ...createMeshComponent('box'), geometry: boxOf(3) });
    rig.run(BUILT);
    expect(top()).toBeCloseTo(1.5);
  });

  it('is left alone when its colour changes, which would wake its body', async () => {
    const box = solidBox();
    const mesh = componentOf(box, 'mesh');
    const rig = await physicsRig([box]);
    const wake = vi.spyOn(SolverBody.prototype, 'wake');

    rig.world.putComponent(box.entity.id, { ...mesh, material: { ...mesh.material, color: '#ff0000' } });
    rig.run(BUILT);

    expect(wake).not.toHaveBeenCalled();
  });

  it('keeps its shape when its friction alone changes', async () => {
    const box = solidBox();
    const collider = colliderOf(box);
    const rig = await physicsRig([box]);
    const tune = vi.spyOn(SolverCollider.prototype, 'tune');

    rig.world.putComponent(box.entity.id, { ...collider, material: { ...collider.material, friction: 1 } });
    rig.run(STEP);

    expect(tune.mock.calls.map(([, keepsShape]) => keepsShape)).toEqual([true]);
  });
});

describe('a mesh Collider of a model', () => {
  /** A world's options whose every asset is a model: no mesh batched, so that a slab's object is its own. */
  const onItsOwn = () => ({
    time: new StudioTime(),
    registries,
    assets: new AssetCache(registries, { resolver: MODEL_FILES, idleBudgetBytes: 0 }),
    settings: settingsWith([renderingBatching, false]),
  });

  it('is built again from the model’s meshes when they land after it was mounted', async () => {
    const loads = stubModels(() => [new Mesh(new BoxGeometry(4, 1, 4))], { manual: true });
    const world = await World.play({ ...onItsOwn(), document: sceneWith([]) });
    onTestFinished(() => world.dispose());
    const physics = assertDefined(physicsOf(world), 'the world’s physics');

    const slab = createEntity('Slab', [
      { ...modelType.create(), assetId: fixedId('asset', 'slab') },
      { ...colliderType.create(), shape: { kind: 'mesh', build: 'triangles' } },
    ]);
    world.spawn(slab);
    world.frame(STEP);
    world.frame(STEP);
    // Nothing to build it from yet, and nothing a metre and a half out.
    expect(physics.raycast({ x: 1.5, y: 5, z: 1.5 }, DOWN, 10)).toBeNull();

    (await vi.waitFor(() => assertDefined(loads[0], 'the slab’s load'))).land();
    await world.binder.whenLoaded();
    // The pass that hands it back, then a tick for the queries to see it.
    world.frame(STEP);
    world.frame(STEP);

    const hit = physics.raycast({ x: 1.5, y: 5, z: 1.5 }, DOWN, 10);
    expect(hit?.entity.id).toBe(slab.entity.id);
    expect(Math.abs((hit?.point.y ?? 0) - 0.5)).toBeLessThan(1e-4);
  });

  it('is built once, at its first pass, from a model already loaded', async () => {
    stubModels(() => [new Mesh(new BoxGeometry(4, 1, 4))]);
    const slab = (at: readonly [number, number, number]) => {
      const template = createEntity('Slab', [
        { ...modelType.create(), assetId: fixedId('asset', 'slab') },
        { ...colliderType.create(), shape: { kind: 'mesh', build: 'triangles' } },
      ]);
      template.entity.transform.position = [...at];
      return template;
    };
    const world = await World.play({ ...onItsOwn(), document: sceneWith([slab([20, 0, 0])]) });
    onTestFinished(() => world.dispose());
    const built = vi.spyOn(Solver.prototype, 'createCollider');

    const spawned = slab([0, 0, 0]);
    world.spawn(spawned);
    world.frame(STEP);
    world.frame(STEP);

    expect(physicsOf(world)?.raycast({ x: 1.5, y: 5, z: 1.5 }, DOWN, 10)?.entity.id).toBe(spawned.entity.id);
    expect(built).toHaveBeenCalledTimes(1);
  });

  it('is built from its model when the scene starts, which waits for it', async () => {
    // Physics no longer waits for the models before the build: the scene's
    // `ready` does, and it starts with the model in place. Built from
    // the empty group a glTF hangs from, an imported level was a box the
    // player fell straight past.
    stubModels(() => [new Mesh(new BoxGeometry(4, 1, 4))]);
    const slab = createEntity('Slab', [
      { ...modelType.create(), assetId: fixedId('asset', 'slab') },
      { ...colliderType.create(), shape: { kind: 'mesh', build: 'triangles' } },
    ]);

    const world = await World.play({ ...onItsOwn(), document: sceneWith([slab]) });
    onTestFinished(() => world.dispose());

    const hit = physicsOf(world)?.raycast({ x: 1.5, y: 5, z: 1.5 }, DOWN, 10);
    expect(hit?.entity.id).toBe(slab.entity.id);
    expect(Math.abs((hit?.point.y ?? 0) - 0.5)).toBeLessThan(1e-4);
  });

  it('is built again from the model reloaded, and what names another is left alone', async () => {
    const SLAB = fixedId('asset', 'slab');
    const POST = fixedId('asset', 'post');
    // The slab's height, as its settings make it: 1 at first, 3 once applied.
    const height = { current: 1 };
    const loads = stubModels((url) => [new Mesh(new BoxGeometry(4, url.includes('slab') ? height.current : 1, 4))]);
    const slab = createEntity('Slab', [
      { ...modelType.create(), assetId: SLAB },
      { ...colliderType.create(), shape: { kind: 'mesh', build: 'triangles' } },
    ]);
    const post = createEntity('Post', [{ ...modelType.create(), assetId: POST }]);
    post.entity.transform.position = [20, 0, 0];

    const options = onItsOwn();
    const world = await World.play({ ...options, document: sceneWith([slab, post]) });
    onTestFinished(() => world.dispose());
    const top = () => physicsOf(world)?.raycast({ x: 1.5, y: 5, z: 1.5 }, DOWN, 10)?.point.y ?? 0;
    expect(Math.abs(top() - 0.5)).toBeLessThan(1e-4);

    height.current = 3;
    options.assets.invalidate(SLAB);
    world.reloadAsset(SLAB);
    // The pass mounts it again; the model lands; the next pass builds the
    // collider from it; the tick after makes it what a query finds.
    world.frame(STEP);
    await world.binder.whenLoaded();
    world.frame(STEP);
    world.frame(STEP);

    expect(loads.map(({ url }) => url)).toEqual(['file:///slab.fbx', 'file:///post.fbx', 'file:///slab.fbx']);
    expect(Math.abs(top() - 1.5)).toBeLessThan(1e-4);
  });

  /** A world with a slab of this model's meshes, whose loads land when the test says so. */
  const slabOf = async (meshes: () => readonly Mesh[], ...others: readonly EntityTemplate[]) => {
    const loads = stubModels(meshes, { manual: true });
    /** Lands the first load, or the second, once it is asked for. */
    const land = async (at: 0 | 1) => (await vi.waitFor(() => assertDefined(loads[at], 'the slab’s load'))).land();
    const slab = createEntity('Slab', [
      { ...modelType.create(), assetId: fixedId('asset', 'slab') },
      { ...colliderType.create(), shape: { kind: 'mesh', build: 'triangles' } },
    ]);
    const options = onItsOwn();
    const playing = World.play({ ...options, document: sceneWith([slab, ...others]) });
    await land(0);
    const world = await playing;
    onTestFinished(() => world.dispose());
    /** The model asked for again, and nothing drawn until it lands. */
    const reload = () => {
      options.assets.invalidate(fixedId('asset', 'slab'));
      world.reloadAsset(fixedId('asset', 'slab'));
      world.frame(STEP);
    };
    const landed = async () => {
      await land(1);
      await world.binder.whenLoaded();
      world.frame(STEP);
      world.frame(STEP);
    };
    return { world, slab, reload, landed };
  };

  it('holds up what rests on it while the model loads again, then is what it has become', async () => {
    // Built from the nothing it drew meanwhile, it was a box 2 cm across, and
    // the ball on it fell 27 cm in the quarter of a second a model took.
    const height = { current: 1 };
    const ball = withBody('sphere', [1.5, 1, 1.5], { interpolate: false });
    const { world, reload, landed } = await slabOf(() => [new Mesh(new BoxGeometry(4, height.current, 4))], ball);
    const at = () => physicsOf(world)?.body(ball.entity.id)?.position.y ?? 0;
    for (let frame = 0; frame < 30; frame += 1) world.frame(STEP);
    const rested = at();
    expect(Math.abs(rested - 1)).toBeLessThan(0.01);

    height.current = 0.5;
    reload();
    for (let frame = 0; frame < 30; frame += 1) world.frame(STEP);
    expect(Math.abs(at() - rested)).toBeLessThan(1e-3);

    await landed();
    for (let frame = 0; frame < 60; frame += 1) world.frame(STEP);
    expect(Math.abs(at() - 0.75)).toBeLessThan(0.01);
  });

  it('built another way while its model loads, is so once it lands', async () => {
    // Two posts, whose hull fills the gap between them and whose triangles do not.
    const posts = [-2, 2].map((x) => {
      const post = new Mesh(new BoxGeometry(1, 1, 1));
      post.position.x = x;
      return post;
    });
    const { world, slab, reload, landed } = await slabOf(() => posts);
    const between = () => physicsOf(world)?.raycast({ x: 0, y: 5, z: 0 }, DOWN, 10) ?? null;
    const on = () => physicsOf(world)?.raycast({ x: 2, y: 5, z: 0 }, DOWN, 10) ?? null;
    expect(on()).not.toBeNull();

    reload();
    world.putComponent(slab.entity.id, { ...componentOf(slab, 'collider'), shape: { kind: 'mesh', build: 'hull' } });
    world.frame(STEP);
    world.frame(STEP);
    // The posts still stand, as they were built.
    expect(on()).not.toBeNull();
    expect(between()).toBeNull();

    // The very meshes it was built from.
    await landed();
    expect(between()?.entity.id).toBe(slab.entity.id);
  });
});
