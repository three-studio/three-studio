import { describe, expect, expectTypeOf, it } from 'vitest';
import { assertDefined } from '../src/assert';
import { prefabKind } from '../src/assets/kinds';
import { readDocument, writeDocument } from '../src/assets/libraries';
import { unknownComponentTypes } from '../src/assets/references';
import { createPrefabInstance } from '../src/components/prefabInstance/defaults';
import { unwrap } from '../src/decoded';
import { fixedId, type ComponentId, type EntityId } from '../src/ids';
import { jsonOf, stableJson } from '../src/json';
import { createCoreRegistries } from '../src/registries';
import {
  componentsOf,
  componentsOfType,
  deleteComponent,
  entitiesWith,
  findComponent,
  findComponentById,
  findComponents,
  hasComponent,
  putComponent,
  renameEntityReferences,
  setComponentsOf,
} from '../src/scene/components';
import { createEmptyScene } from '../src/scene/defaults';
import { createEntity } from '../src/scene/entity';
import { cloneSubtree, insertEntity, removeSubtree, validateHierarchy } from '../src/scene/graph';
import { expandPrefabs, instancedId, prefabFromEntities, prefabJsonOf, prefabToScene, sceneToPrefab } from '../src/scene/prefab';
import type { ComponentDoc, ComponentTypeId, SceneDoc } from '../src/scene/schema';
import { decodeScene, sceneJsonOf, serializeScene } from '../src/scene/serialization';
import * as samples from '../../../test/samples/core';
import { sceneWith } from './fixtures';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
samples.activate(registries);

/*
 * Components live in `scene.components`, by type then by entity then by their
 * own id.
 *
 * Three things are worth pinning here, and only the first is the headline. The
 * query is O(1) rather than a walk of every entity. The identity of a component
 * is its id, so two of one type on one entity survive each other. And an entity
 * that goes takes its components with it, which is the failure the storage
 * change introduces and nothing else would notice: a component keyed by an
 * entity that is not there is unreachable, still serialised, and still counted.
 */

/** A scene of `count` cubes, one of which also carries a beacon. */
function lit(count: number): { scene: SceneDoc; ids: EntityId[]; litId: EntityId } {
  const cubes = [...Array(count)].map(() => samples.boxEntity());
  const scene = sceneWith(cubes);
  const litId = cubes[0]!.entity.id;
  putComponent(scene, litId, samples.beaconType.create());
  return { scene, ids: cubes.map((cube) => cube.entity.id), litId };
}

describe('the tables themselves', () => {
  it('are a Map by type, of Maps by entity, of Maps by component id', () => {
    // A Map is copied and frozen by immer in one step, where a record of ten
    // thousand keys is frozen key by key. The outer one is keyed by type id and
    // open: no list of types stands behind it.
    expectTypeOf<SceneDoc['components']>().toEqualTypeOf<
      Map<ComponentTypeId, Map<EntityId, Map<ComponentId, ComponentDoc>>>
    >();
  });

  it('hold a table only for a type the document has held a component of', () => {
    const scene = sceneWith([]);
    expect(scene.components.size).toBe(0);

    insertEntity(scene, samples.boxEntity());

    expect([...scene.components.keys()]).toEqual(['sample.box']);
  });

  it('keep a table once made, emptied or not', () => {
    const { scene, litId } = lit(1);
    const beacon = assertDefined(findComponent(scene, litId, 'sample.beacon'), 'the beacon');

    deleteComponent(scene, litId, beacon.id);

    // Taking the table out would be a change no entity names, which a reader of
    // the document could only answer by reading all of it again.
    expect(scene.components.get('sample.beacon')).toBeInstanceOf(Map);
    expect(scene.components.get('sample.beacon')?.size).toBe(0);
  });

  it('read a type the document holds no table of as one that holds nothing', () => {
    const cube = samples.boxEntity();
    const scene = sceneWith([cube]);

    expect(componentsOfType(scene, 'sample.beacon').size).toBe(0);
    expect(entitiesWith(scene, 'sample.beacon')).toEqual([]);
    expect(hasComponent(scene, cube.entity.id, 'sample.beacon')).toBe(false);
    expect(findComponent(scene, cube.entity.id, 'sample.beacon')).toBeUndefined();
    expect(findComponents(scene, cube.entity.id, 'sample.beacon')).toEqual([]);
  });

  it('give a component read by its type the type that id names', () => {
    const cube = samples.boxEntity();
    const scene = sceneWith([cube]);

    // The tables hold any component. What is read by a type is narrowed by the
    // `type` it was filed under, so no caller has to claim what it found.
    expectTypeOf(findComponent(scene, cube.entity.id, 'sample.box')).toEqualTypeOf<samples.BoxComponent | undefined>();
    expectTypeOf(findComponent(scene, cube.entity.id, 'sample.beacon')).toEqualTypeOf<samples.BeaconComponent | undefined>();
    expectTypeOf(findComponents(scene, cube.entity.id, 'sample.relay')).toEqualTypeOf<samples.RelayComponent[]>();
    expect(findComponent(scene, cube.entity.id, 'sample.box')?.size).toEqual([1, 1, 1]);
  });

  it('hold an entity\'s components of a type in a Map keyed by their ids', () => {
    const cube = samples.boxEntity();
    const scene = sceneWith([cube]);
    const box = assertDefined(findComponent(scene, cube.entity.id, 'sample.box'), 'the cube\'s box');

    const held = componentsOfType(scene, 'sample.box').get(cube.entity.id);

    expect(held).toBeInstanceOf(Map);
    expect(held?.get(box.id)).toBe(box);
  });
});

describe('listing the components of one type on an entity', () => {
  it('answers every one of them, in the order they were added', () => {
    const cube = samples.boxEntity();
    const scene = sceneWith([cube]);
    const first = samples.relayType.create();
    const second = samples.relayType.create();
    putComponent(scene, cube.entity.id, first);
    putComponent(scene, cube.entity.id, second);

    expect(findComponents(scene, cube.entity.id, 'sample.relay')).toEqual([first, second]);
  });

  it('answers none for a type the entity does not carry, and for an entity that is not there', () => {
    const cube = samples.boxEntity();
    const scene = sceneWith([cube]);

    expect(findComponents(scene, cube.entity.id, 'sample.beacon')).toEqual([]);
    expect(findComponents(scene, fixedId('entity', 'nobody'), 'sample.box')).toEqual([]);
  });

  it('answers a copy of the list, so a caller may delete while it walks', () => {
    const cube = samples.boxEntity();
    const scene = sceneWith([cube]);
    putComponent(scene, cube.entity.id, samples.relayType.create());
    putComponent(scene, cube.entity.id, samples.relayType.create());

    for (const relay of findComponents(scene, cube.entity.id, 'sample.relay')) {
      deleteComponent(scene, cube.entity.id, relay.id);
    }

    expect(findComponents(scene, cube.entity.id, 'sample.relay')).toEqual([]);
    expect(componentsOfType(scene, 'sample.relay').has(cube.entity.id)).toBe(false);
  });
});

describe('asking which entities carry a type', () => {
  it('answers from the table rather than from the entities', () => {
    const { scene, litId } = lit(50);

    // The nine scans this replaced walked every entity and every component of
    // each. What the table costs is the number of *answers*.
    expect(entitiesWith(scene, 'sample.beacon')).toEqual([litId]);
    expect(entitiesWith(scene, 'sample.box')).toHaveLength(50);
    expect(entitiesWith(scene, 'sample.relay')).toEqual([]);
  });

  it('forgets an entity once its last component of a type goes', () => {
    const { scene, litId } = lit(2);
    const beacon = assertDefined(findComponent(scene, litId, 'sample.beacon'), 'the beacon');

    deleteComponent(scene, litId, beacon.id);

    // The entry has to go with the component, or `entitiesWith` reports an
    // entity whose record is an empty object and every caller has to re-check.
    expect(entitiesWith(scene, 'sample.beacon')).toEqual([]);
    expect(hasComponent(scene, litId, 'sample.beacon')).toBe(false);
    expect(hasComponent(scene, litId, 'sample.box')).toBe(true);
  });
});

describe('two components of one type on one entity', () => {
  it('keeps the second one intact when the first is removed', () => {
    const cube = samples.boxEntity();
    const scene = sceneWith([cube]);
    const first = samples.relayType.create();
    const second = { ...samples.relayType.create(), reach: samples.reachOf('beam') };
    putComponent(scene, cube.entity.id, first);
    putComponent(scene, cube.entity.id, second);

    deleteComponent(scene, cube.entity.id, first.id);

    // This is why the third level is the id and not a slot: a slot is a
    // position, and removing the first would slide the second onto it — the
    // override defect reduced to a narrower case but intact.
    const left = componentsOf(registries, scene, cube.entity.id).filter((c) => c.type === 'sample.relay');
    expect(left).toHaveLength(1);
    expect(left[0]?.id).toBe(second.id);
    expect(left[0]?.reach.kind).toBe('beam');
    expect(findComponentById(scene, cube.entity.id, second.id)).toBe(second);
  });

  it('survives a round trip through the file', () => {
    const cube = samples.boxEntity();
    const scene = sceneWith([cube]);
    const first = samples.runnerType.create();
    const second = samples.runnerType.create();
    putComponent(scene, cube.entity.id, first);
    putComponent(scene, cube.entity.id, second);

    const loaded = componentsOf(registries, unwrap(decodeScene(registries, serializeScene(registries, scene)), 'Scene file'), cube.entity.id);

    // Registry order across types still holds: the box comes before both
    // runners. Within one type it does not, and `componentsOf` says so — a
    // document read back from a file lists two runners in id order, because
    // `serializeScene` sorts keys, and ids are random. Asserting the order they
    // were added in passed only when the two happened to sort that way, which
    // was about half of every run.
    expect(loaded[0]!.id).toBe(assertDefined(componentsOf(registries, scene, cube.entity.id)[0], 'the first component').id);
    expect(loaded.slice(1).map((c) => c.id).sort()).toEqual([first.id, second.id].sort());
  });
});

describe('the order an entity lists its components in', () => {
  /** A cube carrying four types, added in an order that is no registry's. */
  function crowded(): { scene: SceneDoc; id: EntityId } {
    const cube = samples.boxEntity();
    const scene = sceneWith([cube]);
    putComponent(scene, cube.entity.id, samples.runnerType.create());
    putComponent(scene, cube.entity.id, samples.beaconType.create());
    putComponent(scene, cube.entity.id, samples.relayType.create());
    return { scene, id: cube.entity.id };
  }

  it('follows the types’ own, whatever order they were added in', () => {
    const { scene, id } = crowded();

    // The array carried the order the author added things in; a table by type
    // has none, so the order the types declare stands in. It is the same for
    // every entity, which the old one was not.
    expect(componentsOf(registries, scene, id).map((c) => c.type)).toEqual(['sample.box', 'sample.beacon', 'sample.relay', 'sample.runner']);
  });

  it('is the same whichever type registered first, so a module’s stands where it says', () => {
    const { scene, id } = crowded();
    const reversed = createCoreRegistries();
    for (const definition of [...registries.components.values()].reverse()) reversed.components.register(definition);

    expect(componentsOf(reversed, scene, id).map((c) => c.type)).toEqual(['sample.box', 'sample.beacon', 'sample.relay', 'sample.runner']);
  });
});

describe('a component of a type this build does not define', () => {
  const FLICKER = fixedId('componentType', 'plugin.flicker');
  const F1 = fixedId('component', 'f1');
  /** As a plugin's file would hold it. Nothing here knows any of its fields. */
  const flicker = { id: 'f1', type: 'plugin.flicker', rate: 3, curve: { keys: [0, 1] } };

  /** A scene file whose one cube also carries a flicker, and the cube's id. */
  function written(): { json: string; cubeId: EntityId } {
    const cube = samples.boxEntity();
    const file = JSON.parse(serializeScene(registries, sceneWith([cube])));
    file.components['plugin.flicker'] = { [cube.entity.id]: { f1: flicker } };
    file.componentVersions['plugin.flicker'] = 1;
    return { json: stableJson(file), cubeId: cube.entity.id };
  }

  function opened(): { scene: SceneDoc; cubeId: EntityId } {
    const { json, cubeId } = written();
    return { scene: unwrap(decodeScene(registries, json), 'Scene file'), cubeId };
  }

  it('is kept exactly as found, apart from the components this build can read', () => {
    const { scene, cubeId } = opened();

    expect(scene.unknownComponents.get(FLICKER)?.components.get(cubeId)?.get(F1)).toEqual(flicker);
    // And handed to no reader of a component: there it would be read as a type
    // it is not.
    expect(scene.components.has(FLICKER)).toBe(false);
    expect(componentsOf(registries, scene, cubeId).map((c) => c.type)).toEqual(['sample.box']);
    expect(findComponentById(scene, cubeId, F1)).toBeUndefined();
  });

  it('is saved back byte for byte', () => {
    const { json } = written();

    expect(serializeScene(registries, unwrap(decodeScene(registries, json), 'Scene file'))).toBe(json);
  });

  it('crosses a message in the one block a file holds it in', () => {
    const { scene, cubeId } = opened();

    const message = JSON.parse(jsonOf(sceneJsonOf(registries, scene)));

    // Written raw, the document would put it under a key no reader reads, and
    // the first save that crossed a process would lose it.
    expect(message.components['plugin.flicker']).toEqual({ [cubeId]: { f1: flicker } });
    expect(message).not.toHaveProperty('unknownComponents');
    expect(unwrap(decodeScene(registries, JSON.stringify(message)), 'Scene file').unknownComponents).toEqual(scene.unknownComponents);
  });

  it('is named among the types the document holds and this build does not know', () => {
    const { scene } = opened();

    expect(unknownComponentTypes(scene)).toEqual(['plugin.flicker']);
    expect(unknownComponentTypes(sceneWith([samples.boxEntity()]))).toEqual([]);
  });

  it('goes with its entity, and leaves no line behind in the file', () => {
    const { scene, cubeId } = opened();

    removeSubtree(scene, cubeId);

    // Left behind it would be unreachable and still written out, for a type
    // nothing here could ever draw or delete.
    expect(scene.unknownComponents.get(FLICKER)?.components.has(cubeId)).toBe(false);
    expect(unknownComponentTypes(scene)).toEqual([]);
    expect(JSON.parse(serializeScene(registries, scene)).components).not.toHaveProperty('plugin.flicker');
    expect(validateHierarchy(scene)).toEqual([]);
  });

  it('is copied with its entity', () => {
    const { scene, cubeId } = opened();

    const copyId = assertDefined(cloneSubtree(scene, cubeId, null), 'the copy of the cube');

    const copy = scene.unknownComponents.get(FLICKER)?.components.get(copyId)?.get(F1);
    expect(copy).toEqual(flicker);
    expect(copy).not.toBe(scene.unknownComponents.get(FLICKER)?.components.get(cubeId)?.get(F1));
  });

  it('stays when what its entity carries of the known types is replaced', () => {
    const { scene, cubeId } = opened();

    setComponentsOf(scene, cubeId, [samples.beaconType.create()]);

    expect(componentsOf(registries, scene, cubeId).map((c) => c.type)).toEqual(['sample.beacon']);
    expect(scene.unknownComponents.get(FLICKER)?.components.get(cubeId)?.get(F1)).toEqual(flicker);
  });

  it('is lifted into a prefab with its entity, through the prefab\'s file and back into a scene', () => {
    const { scene, cubeId } = opened();

    const prefab = prefabFromEntities('Lamp', scene, cubeId);
    const text = writeDocument(registries, prefabKind, prefab);
    const reread = unwrap(readDocument(registries, prefabKind, text, prefab.id), 'Prefab file');

    expect(prefab.unknownComponents.get(FLICKER)?.components.get(cubeId)?.get(F1)).toEqual(flicker);
    expect(JSON.parse(text).components['plugin.flicker']).toEqual({ [cubeId]: { f1: flicker } });
    expect(reread.unknownComponents).toEqual(prefab.unknownComponents);
    expect(JSON.parse(jsonOf(prefabJsonOf(registries, prefab))).components['plugin.flicker']).toEqual({ [cubeId]: { f1: flicker } });
    // Prefab Mode edits the prefab as a scene, and writes it back.
    const edited = prefabToScene(reread);
    expect(edited.unknownComponents).toEqual(prefab.unknownComponents);
    expect(sceneToPrefab(edited, reread).unknownComponents).toEqual(prefab.unknownComponents);
  });

  it('is not carried onto the entities an instance places', () => {
    const { scene, cubeId } = opened();
    const prefab = prefabFromEntities('Lamp', scene, cubeId);
    const host = createEntity('Lamp', [createPrefabInstance(prefab.id)]);
    const level = sceneWith([host]);

    const { scene: expanded } = expandPrefabs(registries, level, new Map([[prefab.id, prefab]]));

    // The expansion is what is drawn, and nothing draws a type nobody defines.
    expect(expanded.entities.has(instancedId(host.entity.id, cubeId))).toBe(true);
    expect(expanded.unknownComponents.size).toBe(0);
  });
});

describe('a scene\'s file', () => {
  it('lists the tables it holds a component of, each with its type\'s version, and nothing else', () => {
    const file = JSON.parse(serializeScene(registries, createEmptyScene()));

    // A table for a type it holds nothing of would be a line that comes and
    // goes with the first beacon and the last; where the document keeps the
    // types this build does not define is no part of it either.
    expect(file).toMatchObject({ componentVersions: {}, components: {} });
    expect(Object.keys(file)).toEqual([
      'componentVersions',
      'components',
      'entities',
      'id',
      'name',
      'rootOrder',
      'version',
    ]);
  });
});

describe('an entity that comes and goes', () => {
  it('takes its components with it', () => {
    const parent = createEntity('Parent');
    const child = samples.boxEntity();
    child.entity.parent = parent.entity.id;
    parent.entity.children = [child.entity.id];
    const scene = sceneWith([parent, child]);

    removeSubtree(scene, parent.entity.id);

    // A component left behind is reachable from nothing, drawn by nothing, and
    // written to disk on the next save — the same family of silent leak.
    expect(entitiesWith(scene, 'sample.box')).toEqual([]);
    expect(validateHierarchy(scene)).toEqual([]);
  });

  it('is reported by the hierarchy check when one is orphaned anyway', () => {
    const cube = samples.boxEntity();
    const scene = sceneWith([cube]);
    scene.entities.delete(cube.entity.id);
    scene.rootOrder = [];

    // The DEV assertion after every mutation. Nothing else would say a word.
    expect(validateHierarchy(scene)).toEqual([
      `components.sample.box holds "${cube.entity.id}", which is not in the entity table`,
    ]);
  });

  it('arrives with them, through the one door that inserts', () => {
    const scene = sceneWith([]);
    const cube = samples.boxEntity();

    expect(insertEntity(scene, cube)).toBe(true);
    expect(componentsOf(registries, scene, cube.entity.id)).toHaveLength(1);
    expect(validateHierarchy(scene)).toEqual([]);
  });

  it('is copied with them, ids and all', () => {
    const cube = samples.boxEntity();
    const scene = sceneWith([cube]);
    const source = assertDefined(componentsOf(registries, scene, cube.entity.id)[0], 'the cube\'s component');

    const copyId = assertDefined(cloneSubtree(scene, cube.entity.id, null), 'the copy of the cube');
    const copy = assertDefined(componentsOf(registries, scene, copyId)[0], 'the copy\'s component');

    // Keeping the id is deliberate: it is unique within its entity, which is
    // exactly what the per-entity table encodes, and a prefab override names a
    // component by it.
    expect(copy.id).toBe(source.id);
    expect(copy).not.toBe(source);
    expect(validateHierarchy(scene)).toEqual([]);
  });
});

describe('the references a component holds to other entities', () => {
  it('asks about what is an id and nothing else, and renames what it is told to', () => {
    const door = fixedId('entity', 'door');
    const copy = fixedId('entity', 'door-copy');
    const runner = { ...samples.runnerType.create(), values: { target: door, empty: '', count: 3 } };
    const asked: string[] = [];

    const [renamed] = renameEntityReferences(registries, [runner], (id) => {
      asked.push(id);
      return id === door ? copy : undefined;
    });

    // An empty string names no entity, so `rename` is never handed one.
    expect(asked).toContain(door);
    expect(asked).not.toContain('');
    expect(renamed).toMatchObject({ values: { target: copy, empty: '', count: 3 } });
  });
});
