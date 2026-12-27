import {
  assertDefined,
  collectDescendants,
  createCameraEntity,
  createEntity,
  createLight,
  createLightEntity,
  createMeshComponent,
  createMeshEntity,
  findComponent,
  fixedId,
  modelType,
  renderingBatching,
  validateHierarchy,
  type ComponentDoc,
  type ComponentTypeId,
  type EntityId,
  type EntityTemplate,
  type SubsystemId,
  prefabKind,
} from '@three-studio/core';
import { BatchedMesh, Mesh, type Object3D } from 'three/webgpu';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { held, nest, prefabWith, sceneWith, settingsWith } from '../../core/test/fixtures';
import { AssetCache } from '../src/assets/AssetCache';
import { NULL_ASSET_RESOLVER, type AssetResolver } from '../src/assets/AssetResolver';
import { StudioTime } from '../src/time/StudioTime';
import {
  World,
  type EditWorldOptions,
  type Phase,
  type Subsystem,
  type SubsystemDefinition,
  type WorldOptions,
} from '../src/world/World';
import { MODEL_FILES, stubModels } from './assetFixtures';
import { builtInRegistries, subsystemsOf } from './registries';

/*
 * A running world keeps its scene as a document of its own, which its game
 * edits — spawns, destroys, instantiates, puts and deletes components — and
 * once a frame, after the late hooks, one pass brings the drawing side and
 * every subsystem in line with it. A subsystem is handed the components of the
 * types it declares, one by one, paired by component id.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const A = fixedId('subsystem', 'a');
const B = fixedId('subsystem', 'b');
const LAMP = fixedId('entity', 'lamp');
const STEP = 1 / 60;

/** What a test calls a component in a log, when it gave it a name; its type otherwise. */
const labels = new WeakMap<ComponentDoc, string>();

function labelled<T extends ComponentDoc>(component: T, label: string): T {
  labels.set(component, label);
  return component;
}

const tag = (component: ComponentDoc): string => labels.get(component) ?? component.type;

/** An entity under an id a log can show. */
function named<T extends EntityTemplate>(template: T, id: EntityId): T {
  template.entity.id = id;
  return template;
}

/**
 * A subsystem mounting `mounts` that logs what it is handed, each mount and
 * unmount saying whether the drawing side holds the entity's object then, and
 * each phase it is given.
 */
function recording(
  id: SubsystemId,
  log: string[],
  mounts: readonly ComponentTypeId[],
  phases: readonly Phase[] = [],
): SubsystemDefinition {
  const name: string = id;
  return {
    id,
    // One rank for all: they are built in the order they are listed.
    order: 100,
    mounts,
    create(world) {
      const drawn = (entityId: EntityId) => (world.binder.getObject(entityId) === undefined ? 'undrawn' : 'drawn');
      const subsystem: Subsystem = {
        mount: (entityId, component) => void log.push(`${name} mount ${entityId}:${tag(component)} ${drawn(entityId)}`),
        patch: (entityId, previous, next) =>
          void log.push(`${name} patch ${entityId}:${tag(previous)}→${previous === next ? 'itself' : tag(next)}`),
        unmount: (entityId, component) =>
          void log.push(`${name} unmount ${entityId}:${tag(component)} ${drawn(entityId)}`),
        settle: () => void log.push(`${name} settle`),
        dispose() {},
      };
      for (const phase of phases) subsystem[phase] = () => void log.push(`${name} ${phase}`);
      return subsystem;
    },
  };
}

/** A log's handouts, its settles left out. */
const handouts = (log: readonly string[]): string[] => log.filter((line) => !line.endsWith(' settle'));

/** The options of a world of these entities, run by these subsystems alone. */
function optionsFor(
  definitions: readonly SubsystemDefinition[],
  templates: readonly EntityTemplate[],
  resolver: AssetResolver = NULL_ASSET_RESOLVER,
): EditWorldOptions {
  const registries = builtInRegistries();
  return {
    time: new StudioTime(),
    document: sceneWith(templates),
    registries: { ...registries, subsystems: subsystemsOf(definitions) },
    assets: new AssetCache(registries, { resolver, idleBudgetBytes: 0 }),
    // Off, so that a mesh's object is the one a test reads.
    settings: settingsWith([renderingBatching, false]),
  };
}

/** A world in Play, disposed when the test finishes. */
async function playing(
  definitions: readonly SubsystemDefinition[],
  templates: readonly EntityTemplate[],
  extra: Pick<WorldOptions, 'libraries'> = {},
  resolver?: AssetResolver,
): Promise<World> {
  const world = await World.play({ ...optionsFor(definitions, templates, resolver), ...extra });
  onTestFinished(() => world.dispose());
  return world;
}

/** The top of the graph an object hangs in. */
function topOf(object: Object3D | undefined): Object3D | undefined {
  let top = object;
  while (top?.parent) top = top.parent;
  return top;
}

describe('a subsystem mounting components', () => {
  it('is handed the components of its types when the world is built, then as they come, and no other', async () => {
    const log: string[] = [];
    const cube = named(createMeshEntity('box'), fixedId('entity', 'cube'));
    const world = await playing(
      [recording(A, log, ['light']), recording(B, log, [])],
      [named(createLightEntity('point'), LAMP), cube, createCameraEntity()],
    );

    expect(handouts(log)).toEqual(['a mount lamp:light drawn']);

    log.length = 0;
    world.putComponent(cube.entity.id, createLight('spot'));
    world.frame(STEP);

    expect(handouts(log)).toEqual(['a mount cube:light drawn']);
  });

  it('unmounts the last registered first, still drawn, mounts the first first, drawn, then settles', async () => {
    const log: string[] = [];
    const world = await playing(
      [recording(A, log, ['light']), recording(B, log, ['light'])],
      [named(createLightEntity('point'), LAMP)],
    );
    log.length = 0;

    world.destroy(LAMP);
    world.spawn(named(createLightEntity('spot'), fixedId('entity', 'torch')));
    world.frame(STEP);

    expect(log).toEqual([
      'b unmount lamp:light drawn',
      'a unmount lamp:light drawn',
      'a mount torch:light drawn',
      'b mount torch:light drawn',
      'a settle',
      'b settle',
    ]);
    expect(world.binder.getObject(LAMP)).toBeUndefined();
  });

  it('pairs by component id: a new id mounts, a new object under one patches, a deleted one unmounts', async () => {
    const log: string[] = [];
    const world = await playing([recording(A, log, ['light'])], [named(createLightEntity('point'), LAMP)]);
    const first = labelled(assertDefined(findComponent(world.document, LAMP, 'light'), "the lamp's light"), 'first');
    log.length = 0;

    const second = labelled(createLight('spot'), 'second');
    world.putComponent(LAMP, second);
    world.reconcile();
    world.putComponent(LAMP, labelled({ ...first, intensity: 3 }, 'brighter'));
    world.reconcile();
    world.deleteComponent(LAMP, second.id);
    world.reconcile();

    expect(handouts(log)).toEqual([
      'a mount lamp:second drawn',
      'a patch lamp:first→brighter',
      'a unmount lamp:second drawn',
    ]);
  });

  it('unmounts every component of what is destroyed, the subtree whole', async () => {
    const log: string[] = [];
    const parent = named(createLightEntity('point'), LAMP);
    const child = named(createLightEntity('spot'), fixedId('entity', 'bulb'));
    const world = await playing([recording(A, log, ['light'])], [nest(parent, child), child]);
    log.length = 0;

    world.destroy(LAMP);
    world.reconcile();

    expect(handouts(log)).toEqual(['a unmount lamp:light drawn', 'a unmount bulb:light drawn']);
  });

  it('unmounts once a child and its parent destroyed in one frame, and their lists name neither', async () => {
    const log: string[] = [];
    const parent = named(createLightEntity('point'), LAMP);
    const child = named(createLightEntity('spot'), fixedId('entity', 'bulb'));
    const other = createEntity('Other');
    const world = await playing([recording(A, log, ['light'])], [nest(parent, child), child, other]);
    log.length = 0;

    world.destroy(child.entity.id);
    world.destroy(LAMP);
    world.frame(STEP);

    expect(handouts(log)).toEqual(['a unmount bulb:light drawn', 'a unmount lamp:light drawn']);
    expect(world.document.rootOrder).toEqual([other.entity.id]);
    expect(validateHierarchy(world.document)).toEqual([]);
  });

  it('hands back as it is each component naming an asset given new values, and no other', async () => {
    const log: string[] = [];
    const steel = fixedId('asset', 'steel');
    const linked = labelled(createMeshComponent('box'), 'linked');
    linked.materialId = steel;
    const crate = named(createEntity('Crate', [linked, createLight('point')]), fixedId('entity', 'crate'));
    const plain = named(createMeshEntity('box'), fixedId('entity', 'plain'));
    const world = await playing([recording(A, log, ['mesh', 'light'])], [crate, plain]);
    log.length = 0;
    const values = { roughness: 1 };

    world.setAssetValues(steel, values);
    world.frame(STEP);

    expect(handouts(log)).toEqual(['a patch crate:linked→itself']);
    expect(world.assetValues(steel)).toBe(values);
  });

  it('says at each settle which entities its pass was over: one it was asked to change, one a model landed on', async () => {
    const passes: (readonly EntityId[])[] = [];
    const watching: SubsystemDefinition = {
      id: A,
      order: 100,
      create: () => ({ settle: (entities) => void passes.push([...entities]), dispose() {} }),
    };
    const loads = stubModels(() => [], { manual: true });
    const crate = named(
      createEntity('Crate', [{ ...modelType.create(), assetId: fixedId('asset', 'crate') }]),
      fixedId('entity', 'crate'),
    );
    // Spawned rather than loaded: a scene is ready once its models have
    // landed, and starts with them in place. A spawn mounts at its frame's
    // pass, whatever it still loads.
    const world = await playing([watching], [], {}, MODEL_FILES);
    world.spawn(crate);
    world.frame(STEP);
    world.frame(STEP);
    expect(passes).toEqual([[crate.entity.id]]);

    assertDefined(loads[0], 'the crate’s load').land();
    await world.binder.whenLoaded();
    world.frame(STEP);

    expect(passes).toEqual([[crate.entity.id], [crate.entity.id]]);
  });
});

describe('a running world’s structural calls', () => {
  it('put a spawn in the document and draw it at once, and the frame’s pass leaves its objects as they are', async () => {
    const world = await playing([], []);
    const crate = createMeshEntity('box');

    expect(world.spawn(crate)).toBe(crate.entity.id);
    expect(world.document.entities.has(crate.entity.id)).toBe(true);
    const drawn = assertDefined(world.binder.getObject(crate.entity.id), 'the crate drawn');
    expect(topOf(drawn)).toBe(world.scene);
    // Moved before the pass, as a script moves what it just spawned.
    drawn.position.x = 4;

    world.frame(STEP);

    expect(world.binder.getObject(crate.entity.id)).toBe(drawn);
    expect(drawn.position.x).toBe(4);
  });

  it('draw whole a model already loaded, which the pass then hands over once', async () => {
    stubModels(() => [new Mesh()]);
    const passes: (readonly EntityId[])[] = [];
    const watching: SubsystemDefinition = {
      id: A,
      order: 100,
      create: () => ({ settle: (entities) => void passes.push([...entities]), dispose() {} }),
    };
    const crate = () => createEntity('Crate', [{ ...modelType.create(), assetId: fixedId('asset', 'crate') }]);
    // In the scene, so loaded before it starts.
    const world = await playing([watching], [crate()], {}, MODEL_FILES);
    passes.length = 0;

    const spawned = crate();
    world.spawn(spawned);
    // What a script reads of what it just spawned, and what the frame draws.
    const parts: Object3D[] = [];
    world.binder.getObject(spawned.entity.id)?.traverse((part) => void (part instanceof Mesh && parts.push(part)));
    expect(parts).toHaveLength(1);

    for (let frame = 0; frame < 3; frame += 1) world.frame(STEP);
    await world.binder.whenLoaded();
    world.frame(STEP);
    expect(passes).toEqual([[spawned.entity.id]]);
  });

  it('place a prefab whole, and destroy a placement with everything it placed', async () => {
    const tower = fixedId('asset', 'tower');
    const base = createMeshEntity('box');
    const middle = createMeshEntity('box');
    const top = createMeshEntity('sphere');
    const prefab = { ...prefabWith('Tower', [nest(base, nest(middle, top)), middle, top], base.entity.id), id: tower };
    const world = await playing([], [], { libraries: new Map([held(prefabKind, new Map([[tower, prefab]]))]) });

    const root = assertDefined(
      world.instantiate(tower, { transform: { position: [0, 2, 0], rotation: [0, 0, 0], scale: [1, 1, 1] } }),
      'the placement',
    );
    const placed = [root, ...collectDescendants(world.document, root)];
    expect(placed).toHaveLength(4);
    // Drawn from the call, each under its own parent.
    for (const entityId of placed) expect(topOf(world.binder.getObject(entityId))).toBe(world.scene);
    for (const entityId of placed) {
      const parent = world.document.entities.get(entityId)?.parent ?? null;
      if (parent !== null) expect(world.binder.getObject(entityId)?.parent).toBe(world.binder.getObject(parent));
    }

    world.frame(STEP);
    for (const entityId of placed) expect(topOf(world.binder.getObject(entityId))).toBe(world.scene);
    expect(world.binder.getObject(root)?.position.y).toBe(2);

    world.destroy(root);
    expect(world.document.entities.size).toBe(0);
    world.frame(STEP);
    for (const entityId of placed) expect(world.binder.getObject(entityId)).toBeUndefined();
  });

  it('leave the batches to the draw, which groups what the frame spawned and placed in one go', async () => {
    // A regroup walks every batchable mesh the world draws: one at each call
    // made a thousand placements in a frame take a second rather than 60 ms.
    const crate = fixedId('asset', 'crate');
    const box = createMeshEntity('box');
    const options = optionsFor([], Array.from({ length: 4 }, () => createMeshEntity('box')));
    const world = await World.play({
      ...options,
      settings: settingsWith([renderingBatching, true]),
      libraries: new Map([held(prefabKind, new Map([[crate, { ...prefabWith('Crate', [box], box.entity.id), id: crate }]]))]),
    });
    onTestFinished(() => world.dispose());
    const batches = () =>
      world.binder.root.children.filter((child) => child instanceof BatchedMesh).map((batch) => batch.name);
    world.prepareDraw();
    expect(batches()).toEqual(['Batch(4)']);

    world.spawn(createMeshEntity('box'));
    world.spawn(createMeshEntity('box'));
    world.instantiate(crate);
    world.frame(STEP);
    expect(batches()).toEqual(['Batch(4)']);

    world.prepareDraw();
    expect(batches()).toEqual(['Batch(7)']);
  });

  it('are reconciled once a frame, after the late hooks, not when nothing was asked', async () => {
    const log: string[] = [];
    const world = await playing([recording(A, log, ['light'], ['update', 'lateUpdate'])], []);
    log.length = 0;

    world.spawn(named(createLightEntity('point'), LAMP));
    world.frame(STEP);
    world.frame(STEP);

    expect(log).toEqual([
      'a update',
      'a lateUpdate',
      'a mount lamp:light drawn',
      'a settle',
      'a update',
      'a lateUpdate',
    ]);
  });

  it('are reconciled outside a frame when asked, as a paused host asks', async () => {
    const log: string[] = [];
    const world = await playing([recording(A, log, ['light'])], []);
    log.length = 0;

    world.spawn(named(createLightEntity('point'), LAMP));
    world.reconcile();

    expect(log).toEqual(['a mount lamp:light drawn', 'a settle']);
  });

  it('refuse an edit world, whose document is the editor’s', () => {
    const lamp = createLightEntity('point');
    const world = World.edit(optionsFor([], [lamp]));
    onTestFinished(() => world.dispose());
    const light = assertDefined(findComponent(world.document, lamp.entity.id, 'light'), "the lamp's light");

    expect(() => world.spawn(createEntity('Crate'))).toThrow(/an edit world's document/);
    expect(() => world.instantiate(fixedId('asset', 'tower'))).toThrow(/an edit world's document/);
    expect(() => world.destroy(lamp.entity.id)).toThrow(/an edit world's document/);
    expect(() => world.putComponent(lamp.entity.id, createLight('spot'))).toThrow(/an edit world's document/);
    expect(() => world.deleteComponent(lamp.entity.id, light.id)).toThrow(/an edit world's document/);
    expect(() => world.setAssetValues(fixedId('asset', 'steel'), {})).toThrow(/an edit world's document/);
  });
});

describe('an entity’s own fields on the drawing side', () => {
  it('keep what a script did to its object through a component put on its entity', async () => {
    const cube = createMeshEntity('box');
    const world = await playing([], [cube]);
    const object = assertDefined(world.binder.getObject(cube.entity.id), "the cube's object");

    object.visible = false;
    object.name = 'Hidden by a script';
    world.putComponent(cube.entity.id, createLight('point'));
    world.frame(STEP);

    expect(object.visible).toBe(false);
    expect(object.name).toBe('Hidden by a script');
  });

  it('follow a change the document makes to them', () => {
    const cube = createMeshEntity('box');
    const world = World.edit(optionsFor([], [cube]));
    onTestFinished(() => world.dispose());
    const object = assertDefined(world.binder.getObject(cube.entity.id), "the cube's object");
    const changed = new Set([cube.entity.id]);

    world.binder.sync(sceneWith([{ ...cube, entity: { ...cube.entity, visible: false, name: 'Hidden' } }]), changed);
    expect([object.visible, object.name]).toEqual([false, 'Hidden']);

    world.binder.sync(sceneWith([cube]), changed);
    expect([object.visible, object.name]).toEqual([true, cube.entity.name]);
  });
});
