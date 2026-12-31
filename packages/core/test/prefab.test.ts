import { describe, expect, it } from 'vitest';
import { assertDefined } from '../src/assert';
import { prefabKind } from '../src/assets/kinds';
import { readDocument, writeDocument } from '../src/assets/libraries';
import { createPrefabInstance } from '../src/components/prefabInstance/defaults';
import { PREFAB_FORMAT_VERSION } from '../src/constants';
import { unwrap, type Decoded } from '../src/decoded';
import { fixedId, type AssetId } from '../src/ids';
import { jsonOf, stableJson } from '../src/json';
import { componentsOf, componentsOfType, findComponent, putComponent } from '../src/scene/components';
import { createEntity } from '../src/scene/entity';
import { insertEntity } from '../src/scene/graph';
import {
  applyPrefabOverride,
  decodePrefab,
  expandPrefabs,
  instanceOwnerOf,
  instancedId,
  prefabFromEntities,
  prefabInstanceOf,
  prefabJsonOf,
  prefabToScene,
  prefabVariantOf,
  renamedId,
  sceneToPrefab,
  splitInstancedId,
  variantBaseOf,
  type PrefabDoc,
} from '../src/scene/prefab';
import type { PrefabInstanceComponent } from '../src/scene/schema';
import * as samples from '../../../test/samples/core';
import { nest, prefabWith, sceneWith } from './fixtures';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
samples.activate(registries);

/*
 * A prefab is held by reference, so a thousand trees are a thousand lines in
 * the scene rather than a thousand copies. The price is that what you see is
 * derived, and everything downstream — the binder, the physics world, the
 * behaviour registry — must still be handed a plain scene.
 */

const PREFAB_1 = fixedId('asset', 'prefab-1');
const PREFAB_2 = fixedId('asset', 'prefab-2');
const PREFAB_LOOP = fixedId('asset', 'prefab-loop');
const AIM = fixedId('asset', 'aim');
const TREE = fixedId('asset', 'tree');
const LAMP = fixedId('asset', 'lamp');
const ROOM = fixedId('asset', 'room');
const HORN = fixedId('asset', 'horn');
const BELL = fixedId('asset', 'bell');

/** A trunk with one branch, so parenting inside the prefab is exercised. */
function treePrefab(): PrefabDoc {
  const trunk = samples.boxEntity('Trunk');
  const leaves = samples.boxEntity('Leaves');
  leaves.entity.parent = trunk.entity.id;
  leaves.entity.transform.position = [0, 2, 0];
  trunk.entity.children = [leaves.entity.id];
  return prefabWith('Tree', [trunk, leaves], trunk.entity.id);
}

/**
 * An entity that places a prefab.
 *
 * `_prefab` is never read: the instance names `PREFAB_1`, the id `library`
 * serves whichever prefab it is given under. It stays so that each call says
 * which prefab it places.
 */
function instanceOf(_prefab: PrefabDoc, at: [number, number, number] = [0, 0, 0]) {
  const host = createEntity('Tree', [
    createPrefabInstance(PREFAB_1),
  ]);
  host.entity.transform.position = at;
  return host;
}

const library = (prefab: PrefabDoc) => ({ get: (id: AssetId) => (id === PREFAB_1 ? prefab : undefined) });

/** A prefab read from its text under the asset id its reader knows, by a reader that cannot go on without it. */
const readPrefab = (text: string, id: AssetId = TREE): PrefabDoc => unwrap(readDocument(registries, prefabKind, text, id), 'Prefab file');

/** Where each fault of a refused prefab sits, by its code and its path. */
const where = (decoded: Decoded<unknown>): string[] =>
  decoded.ok ? [] : decoded.diagnostics.map(({ code, path }) => `${code} ${path.join('.')}`);

/*
 * A prefab file is the document as text, written as a scene is: key-sorted, so
 * that it diffs. The same text is what the bridge carries, in and out.
 */
describe('a prefab as text', () => {
  it('is written key-sorted with the tables it holds and their versions, and read back as it was', () => {
    const prefab = { ...treePrefab(), id: TREE };

    const text = writeDocument(registries, prefabKind, prefab);

    // Sorting it again changes nothing, and it lists the types it holds a
    // component of, each with its version, as a scene's file does.
    expect(text).toBe(stableJson(JSON.parse(text)));
    expect(JSON.parse(text).componentVersions).toEqual({ 'sample.box': 1 });
    expect(Object.keys(JSON.parse(text).components)).toEqual(['sample.box']);
    expect(readPrefab(text)).toEqual(prefab);
    expect(writeDocument(registries, prefabKind, readPrefab(text))).toBe(text);
  });

  it.each([[8], [10], [undefined]])('is refused at version %j, in one line and nothing converted', (version) => {
    // Without a root besides, which the refusal does not get as far as saying.
    const older = jsonOf({ ...prefabJsonOf(registries, treePrefab()), version, root: undefined });

    expect(() => readPrefab(older)).toThrow(
      new RegExp(`^Prefab file\\nversion: written in .*; this version reads format ${PREFAB_FORMAT_VERSION} and does not convert it$`),
    );
    expect(PREFAB_FORMAT_VERSION).toBe(9);
  });

  it('is refused in words when it is not JSON', () => {
    expect(() => readPrefab('{ not json')).toThrow(/^Prefab file\nis not JSON \(/);
  });

  /*
   * A prefab is an asset, and the place that read it knows the asset's id: its
   * sidecar's, or its key in a library. A second copy inside the file is what a
   * hand edit or a copied file makes disagree with the first.
   */
  it('holds no id of its own, and takes the one its reader knows it by', () => {
    const text = writeDocument(registries, prefabKind, treePrefab());

    expect(JSON.parse(text)).not.toHaveProperty('id');
    expect(readPrefab(text, TREE).id).toBe(TREE);
    expect(readPrefab(text, LAMP).id).toBe(LAMP);
  });

  it('refuses a file that still names an id of its own', () => {
    const text = jsonOf({ ...prefabJsonOf(registries, treePrefab()), id: TREE });

    expect(where(readDocument(registries, prefabKind, text, TREE))).toEqual(['field.unexpected id']);
  });

  it('is refused when its root is no entity of it, where every copy would hang under an entity named nothing', () => {
    const json = prefabJsonOf(registries, treePrefab());

    expect(where(readDocument(registries, prefabKind, jsonOf({ ...json, root: '' }), TREE))).toEqual(['field.invalid root']);
    expect(where(readDocument(registries, prefabKind, jsonOf({ ...json, root: 7 }), TREE))).toEqual(['field.invalid root']);
    expect(where(readDocument(registries, prefabKind, jsonOf({ ...json, root: undefined }), TREE))).toEqual(['field.missing root']);
    expect(where(readDocument(registries, prefabKind, jsonOf({ ...json, root: 'nobody' }), TREE))).toEqual(['field.invalid root']);
  });

  it('refuses a type written at another version, as a scene does', () => {
    const lamp = samples.beaconEntity();
    const file = JSON.parse(writeDocument(registries, prefabKind, prefabWith('Lamp', [lamp], lamp.entity.id)));
    file.componentVersions['sample.beacon'] = 2;

    expect(where(readDocument(registries, prefabKind, JSON.stringify(file), LAMP))).toEqual([
      'type.version componentVersions.sample.beacon',
    ]);
  });

  it('keeps a type no module here defines, at its version, and writes both back byte for byte', () => {
    const trunk = samples.boxEntity();
    const file = JSON.parse(writeDocument(registries, prefabKind, prefabWith('Tree', [trunk], trunk.entity.id)));
    file.components['plugin.sway'] = { [trunk.entity.id]: { 'sway-1': { id: 'sway-1', type: 'plugin.sway', gust: 2 } } };
    file.componentVersions['plugin.sway'] = 4;
    const text = stableJson(file);

    expect(writeDocument(registries, prefabKind, readPrefab(text))).toBe(text);
  });

  it('holds its entities in a Map once read', () => {
    const read = readPrefab(writeDocument(registries, prefabKind, treePrefab()));

    expect(read.entities).toBeInstanceOf(Map);
    expect(read.entities.size).toBe(2);
  });

  it('refuses a document handed over as it stands, which no file holds', () => {
    // A document is no file: its tables are Maps, and it carries what a file
    // writes elsewhere or not at all.
    expect(decodePrefab(registries, treePrefab(), TREE).ok).toBe(false);
  });
});

describe('prefab expansion', () => {
  it('replaces an instance with the prefab contents, parented to it', () => {
    const prefab = treePrefab();
    const host = instanceOf(prefab, [5, 0, 5]);
    const { scene } = expandPrefabs(registries, sceneWith([host]), library(prefab));

    const produced = [...scene.entities.values()].filter((e) => instanceOwnerOf(e.id) === host.entity.id);
    expect(produced.map((e) => e.name).sort()).toEqual(['Leaves', 'Trunk']);

    // The prefab root hangs under the entity that placed it, so the instance's
    // transform is what puts the copy in the world.
    const trunk = produced.find((e) => e.name === 'Trunk')!;
    expect(trunk.parent).toBe(host.entity.id);
    const leaves = produced.find((e) => e.name === 'Leaves')!;
    expect(leaves.parent).toBe(trunk.id);

    // The host is still there, still carrying the reference.
    expect(scene.entities.get(host.entity.id)?.transform.position).toEqual([5, 0, 5]);
  });

  it('gives each instance its own copies', () => {
    const prefab = treePrefab();
    const a = instanceOf(prefab, [0, 0, 0]);
    const b = instanceOf(prefab, [10, 0, 0]);
    const { scene } = expandPrefabs(registries, sceneWith([a, b]), library(prefab));

    // Two instances, four entities, and no id collides — which is the whole
    // reason instanced ids carry the instance they belong to.
    expect(scene.entities.size).toBe(6);
    expect(scene.entities.get(instancedId(a.entity.id, prefab.root))).toBeDefined();
    expect(scene.entities.get(instancedId(b.entity.id, prefab.root))).toBeDefined();
  });

  it('applies overrides without touching the prefab', () => {
    const prefab = treePrefab();
    const host = instanceOf(prefab);
    const instance = host.components[0] as PrefabInstanceComponent;
    instance.overrides = {
      [prefab.root]: { name: 'Short trunk', transform: { scale: [1, 0.5, 1] } },
    };

    const { scene } = expandPrefabs(registries, sceneWith([host]), library(prefab));
    const trunk = assertDefined(scene.entities.get(instancedId(host.entity.id, prefab.root)), 'the placed trunk');

    expect(trunk.name).toBe('Short trunk');
    expect(trunk.transform.scale).toEqual([1, 0.5, 1]);
    // The asset is what every other instance reads; an override must not reach it.
    expect(prefab.entities.get(prefab.root)?.name).toBe('Trunk');
  });

  it('overrides a property of one component and leaves its siblings alone', () => {
    const prefab = treePrefab();
    putComponent(prefab, prefab.root, samples.beaconType.create());
    const trunkParts = componentsOf(registries, prefab, prefab.root);
    const box = assertDefined(trunkParts[0], 'the trunk\'s box');
    const beacon = assertDefined(trunkParts[1], 'the trunk\'s beacon');

    const host = instanceOf(prefab);
    (host.components[0] as PrefabInstanceComponent).overrides = {
      [prefab.root]: { components: { [beacon.id]: { strength: 0.2 } } },
    };

    const { scene } = expandPrefabs(registries, sceneWith([host]), library(prefab));
    const built = assertDefined(scene.entities.get(instancedId(host.entity.id, prefab.root)), 'the placed trunk');

    // By id, so this lands on the beacon however the prefab is reordered
    // later. Keyed by position, inserting anything before it moved the override
    // onto the box.
    const parts = componentsOf(registries, scene, built.id);
    expect(parts.find((c) => c.id === beacon.id)).toMatchObject({ type: 'sample.beacon', strength: 0.2 });
    expect(parts.find((c) => c.id === box.id)?.type).toBe('sample.box');
  });

  it('does not apply an override that no longer fits its component, and keeps it as written', () => {
    const prefab = treePrefab();
    const relay = samples.relayType.create();
    putComponent(prefab, prefab.root, relay);

    const host = instanceOf(prefab);
    const [instance] = host.components;
    if (instance?.type !== 'prefabInstance') throw new Error('no instance on the host');
    const overrides = {
      [prefab.root]: { components: { [relay.id]: { reach: 'sphere', radius: 0.4, tuningId: null } } },
    };
    instance.overrides = overrides;

    const { scene } = expandPrefabs(registries, sceneWith([host]), library(prefab));
    const built = componentsOf(registries, scene, instancedId(host.entity.id, prefab.root)).find(
      (c) => c.id === relay.id,
    );

    // A name where the union lives: applied, the runtime would build nothing.
    // The relay is the prefab's, and the override is still the instance's.
    expect(built).toEqual(relay);
    expect(instance.overrides).toBe(overrides);
  });

  it('lets a whole union in an override win', () => {
    const prefab = treePrefab();
    const relay = samples.relayType.create();
    putComponent(prefab, prefab.root, relay);
    const beam = { ...samples.reachOf('beam'), length: 4 };

    const host = instanceOf(prefab);
    (host.components[0] as PrefabInstanceComponent).overrides = {
      [prefab.root]: { components: { [relay.id]: { reach: beam } } },
    };

    const { scene } = expandPrefabs(registries, sceneWith([host]), library(prefab));
    const built = componentsOf(registries, scene, instancedId(host.entity.id, prefab.root)).find(
      (c) => c.id === relay.id,
    );
    expect(built).toEqual({ ...relay, reach: beam });
  });

  it('changes a field by its path and follows the prefab around it, where one held whole, as they were before, follows nothing', () => {
    const prefab = treePrefab();
    const relay = samples.relayType.create();
    putComponent(prefab, prefab.root, relay);
    const placed = (said: Record<string, unknown>) => {
      const host = createEntity('Tree', [
        { ...createPrefabInstance(PREFAB_1), overrides: { [prefab.root]: { components: { [relay.id]: said } } } },
      ]);
      const { scene } = expandPrefabs(registries, sceneWith([host]), library(prefab));
      return findComponent(scene, instancedId(host.entity.id, prefab.root), 'sample.relay');
    };
    const whole = { ...relay.tuning, gain: 2 };
    // The prefab's author gives it a signal, after both were recorded.
    const signalled = { ...relay.tuning, signalId: HORN };
    putComponent(prefab, prefab.root, { ...relay, tuning: signalled });

    expect(placed({ 'tuning.gain': 2 })).toEqual({ ...relay, tuning: { ...signalled, gain: 2 } });
    expect(placed({ tuning: whole })).toEqual({ ...relay, tuning: whole });
    // Edited since, it is still whole, and the edit over it.
    expect(placed({ tuning: whole, 'tuning.signalId': BELL })).toEqual({ ...relay, tuning: { ...whole, signalId: BELL } });
  });

  it('follows the component it names when the prefab is reordered', () => {
    const prefab = treePrefab();
    putComponent(prefab, prefab.root, samples.relayType.create());
    const relay = assertDefined(componentsOf(registries, prefab, prefab.root)[1], 'the trunk\'s relay');

    const host = instanceOf(prefab);
    (host.components[0] as PrefabInstanceComponent).overrides = {
      [prefab.root]: { components: { [relay.id]: { tuningId: HORN } } },
    };

    // The author adds another component before it, which used to slide every override of
    // every instance one place along when they were named by position.
    putComponent(prefab, prefab.root, samples.beaconType.create());

    const { scene } = expandPrefabs(registries, sceneWith([host]), library(prefab));
    const built = assertDefined(scene.entities.get(instancedId(host.entity.id, prefab.root)), 'the placed trunk');

    const parts = componentsOf(registries, scene, built.id);
    expect(parts.find((c) => c.id === relay.id)).toMatchObject({ tuningId: HORN });
    expect(parts.find((c) => c.type === 'sample.relay')).toBeDefined();
    expect(parts.find((c) => c.type === 'sample.box')).not.toMatchObject({ tuningId: HORN });
  });

  it('drops an override whose component no longer exists', () => {
    const prefab = treePrefab();
    const host = instanceOf(prefab);
    (host.components[0] as PrefabInstanceComponent).overrides = {
      [prefab.root]: { components: { [fixedId('component', 'gone-long-ago')]: { strength: 0.2 } } },
    };

    // The prefab was restructured after the override was recorded. Unity has
    // the same problem and the same answer: forget it rather than fail.
    expect(() => expandPrefabs(registries, sceneWith([host]), library(prefab))).not.toThrow();
  });

  it('leaves an instance whose prefab is missing as an empty entity', () => {
    const host = instanceOf(treePrefab());
    const { scene } = expandPrefabs(registries, sceneWith([host]), { get: () => undefined });

    // Deleting what an author placed because an asset is momentarily
    // unreadable is worse than showing nothing there.
    expect(scene.entities.get(host.entity.id)).toBeDefined();
    expect(scene.entities.size).toBe(1);
  });

  it('hands back the same entity objects when nothing changed', () => {
    const prefab = treePrefab();
    const host = instanceOf(prefab);
    const scene = sceneWith([host]);

    const first = expandPrefabs(registries, scene, library(prefab));
    const second = expandPrefabs(registries, scene, library(prefab), first);

    // The binder decides what to rebuild by comparing identity, so a fresh copy
    // each time would throw away every geometry and material in the scene.
    const id = instancedId(host.entity.id, prefab.root);
    expect(second.scene.entities.get(id)).toBe(first.scene.entities.get(id));
  });

  it('hands back the same components when nothing changed, which the binder reads by identity too', () => {
    const prefab = treePrefab();
    const host = instanceOf(prefab);
    const scene = sceneWith([host]);

    const first = expandPrefabs(registries, scene, library(prefab));
    const second = expandPrefabs(registries, scene, library(prefab), first);

    const id = instancedId(host.entity.id, prefab.root);
    const placed = componentsOfType(first.scene, 'sample.box').get(id);
    expect(placed?.size).toBe(1);
    expect(componentsOfType(second.scene, 'sample.box').get(id)).toBe(placed);
  });

  it('writes into no table the scene owns', () => {
    const prefab = treePrefab();
    const host = instanceOf(prefab);
    const own = samples.boxEntity();
    const scene = sceneWith([host, own]);

    const { scene: expanded } = expandPrefabs(registries, scene, library(prefab));

    // The expansion adds what the instance produced to a copy of each table. Added
    // to the scene's own, it would reach the document the author edits, and the
    // next save would write the placed copies out as if they had been drawn.
    expect(componentsOfType(expanded, 'sample.box').size).toBe(3);
    expect([...componentsOfType(scene, 'sample.box').keys()]).toEqual([own.entity.id]);
    expect(componentsOfType(expanded, 'sample.box')).not.toBe(componentsOfType(scene, 'sample.box'));
    // And what the scene holds is the very same inner table, not a copy.
    expect(componentsOfType(expanded, 'sample.box').get(own.entity.id)).toBe(componentsOfType(scene, 'sample.box').get(own.entity.id));
  });

  it('puts what a prefab places in the expanded scene\'s tables, where whoever looks for a type finds it', () => {
    const lamp = samples.beaconEntity();
    const prefab = prefabWith('Lamp', [lamp], lamp.entity.id);
    const host = createEntity('Lamp', [createPrefabInstance(PREFAB_1)]);
    const scene = sceneWith([host]);

    const { scene: expanded } = expandPrefabs(registries, scene, library(prefab));

    // A level whose beacons all come from instances has none in the document:
    // whether a scene has any is asked of the expanded one.
    expect(componentsOfType(scene, 'sample.beacon').size).toBe(0);
    expect(componentsOfType(expanded, 'sample.beacon').size).toBe(1);
  });

  it('rebuilds an instance whose overrides changed', () => {
    const prefab = treePrefab();
    const host = instanceOf(prefab);
    const first = expandPrefabs(registries, sceneWith([host]), library(prefab));

    const edited = structuredClone(host);
    (edited.components[0] as PrefabInstanceComponent).overrides = {
      [prefab.root]: { name: 'Edited' },
    };
    const second = expandPrefabs(registries, sceneWith([edited]), library(prefab), first);

    expect(second.scene.entities.get(instancedId(host.entity.id, prefab.root))?.name).toBe('Edited');
  });
});

/*
 * One override folded into one entity, which is what the expansion does for each
 * entity it places and what "apply overrides" does to the prefab: the same
 * function, so that the two cannot disagree about what an override means.
 */
describe('folding one override into an entity', () => {
  /** A copy of a prefab's root, and the box and the beacon it holds. */
  function lit() {
    const prefab = treePrefab();
    putComponent(prefab, prefab.root, samples.beaconType.create());
    const [box, beacon] = componentsOf(registries, prefab, prefab.root);
    return {
      entity: structuredClone(assertDefined(prefab.entities.get(prefab.root), 'the prefab root')),
      box: assertDefined(box, 'its box'),
      beacon: assertDefined(beacon, 'its beacon'),
    };
  }

  it('reaches the component it names, and no other', () => {
    const { entity, box, beacon } = lit();

    const folded = applyPrefabOverride(registries, entity, [box, beacon], { components: { [beacon.id]: { strength: 0.2 } } });

    expect(folded.find((component) => component.id === beacon.id)).toMatchObject({ type: 'sample.beacon', strength: 0.2 });
    // The very same object: nothing named it.
    expect(folded.find((component) => component.id === box.id)).toBe(box);
  });

  it('drops an override that names a component the prefab lost', () => {
    const { entity, box, beacon } = lit();

    const folded = applyPrefabOverride(registries, entity, [box, beacon], {
      components: { [fixedId('component', 'lost-long-ago')]: { strength: 0.2 } },
    });

    // Not an error and not a new component: the prefab was restructured after
    // the override was recorded, and forgetting it is the answer Unity gives.
    expect(folded).toEqual([box, beacon]);
  });

  it('never lets an override change the id it is looked up by', () => {
    const { entity, box, beacon } = lit();

    const folded = applyPrefabOverride(registries, entity, [box, beacon], {
      components: { [beacon.id]: { id: 'somebody-else', strength: 0.2 } },
    });

    expect(folded.map((component) => component.id)).toEqual([box.id, beacon.id]);
  });
});

/*
 * A prefab that places other prefabs. Unity got here in 2018.3 and it is the
 * first thing anyone asks for: a lamp prefab used inside a room prefab.
 */
describe('nested prefabs', () => {
  /** A room holding one instance of the tree prefab. */
  function roomPrefab(): PrefabDoc {
    const floor = samples.boxEntity('Floor');
    const planted = createEntity('Planted tree', [
      createPrefabInstance(PREFAB_1),
    ]);
    planted.entity.parent = floor.entity.id;
    planted.entity.transform.position = [1, 0, 1];
    floor.entity.children = [planted.entity.id];
    return prefabWith('Room', [floor, planted], floor.entity.id);
  }

  const twoPrefabs = (tree: PrefabDoc, room: PrefabDoc) => ({
    get: (id: AssetId) => (id === PREFAB_1 ? tree : id === PREFAB_2 ? room : undefined),
  });

  function roomInstance() {
    return createEntity('Room', [
      createPrefabInstance(PREFAB_2),
    ]);
  }

  it('expands a prefab placed inside another prefab', () => {
    const tree = treePrefab();
    const room = roomPrefab();
    const host = roomInstance();

    const { scene } = expandPrefabs(registries, sceneWith([host]), twoPrefabs(tree, room));
    const names = [...scene.entities.values()].map((entity) => entity.name);

    // Before this, the inner instance was copied as an entity carrying a
    // component nothing ever read, so a room arrived with no tree in it.
    expect(names).toContain('Trunk');
    expect(names).toContain('Leaves');

    // The nesting shows in the id, and the owner stays the instance the author
    // actually placed.
    const nestedHost = instancedId(host.entity.id, [...room.entities.values()].find((e) => e.name === 'Planted tree')!.id);
    expect(scene.entities.get(instancedId(nestedHost, tree.root))?.parent).toBe(nestedHost);
    expect(instanceOwnerOf(instancedId(nestedHost, tree.root))).toBe(host.entity.id);
  });

  it('stops rather than hangs when a prefab contains itself', () => {
    const loop = createEntity('Root', [createPrefabInstance(PREFAB_LOOP)]);
    const selfish = prefabWith('Selfish', [loop], loop.entity.id);

    const host = createEntity('Loop', [
      createPrefabInstance(PREFAB_LOOP),
    ]);

    // Reachable by hand-editing a file, or by a rename that makes two assets
    // agree on an id. An editor that freezes is worse than one that shows less.
    const library = { get: () => selfish };
    expect(() => expandPrefabs(registries, sceneWith([host]), library)).not.toThrow();
    expect(expandPrefabs(registries, sceneWith([host]), library).scene.entities.size).toBeLessThan(5);
  });

  it('rebuilds when the inner prefab changed, not just the outer one', () => {
    const tree = treePrefab();
    const room = roomPrefab();
    const host = roomInstance();
    const scene = sceneWith([host]);

    const first = expandPrefabs(registries, scene, twoPrefabs(tree, room));
    const editedTree = structuredClone(tree);
    [...editedTree.entities.values()].find((e) => e.name === 'Trunk')!.name = 'Thick trunk';
    const second = expandPrefabs(registries, scene, twoPrefabs(editedTree, room), first);

    // The outer instance and its own prefab are untouched objects, so an
    // identity check on those alone would have handed back the stale room.
    const names = [...second.scene.entities.values()].map((entity) => entity.name);
    expect(names).toContain('Thick trunk');
  });

  it('still reuses everything when nothing changed', () => {
    const tree = treePrefab();
    const room = roomPrefab();
    const host = roomInstance();
    const scene = sceneWith([host]);
    const library = twoPrefabs(tree, room);

    const first = expandPrefabs(registries, scene, library);
    const second = expandPrefabs(registries, scene, library, first);

    for (const id of first.scene.entities.keys()) {
      expect(second.scene.entities.get(id)).toBe(first.scene.entities.get(id));
    }
  });

  it('expands one instance per entity, so ids cannot collide', () => {
    const prefab = treePrefab();
    const host = instanceOf(prefab);
    host.components.push(createPrefabInstance(PREFAB_1));

    // Two instances on one entity would build the same ids twice and quietly
    // keep half of each.
    const { scene } = expandPrefabs(registries, sceneWith([host]), library(prefab));
    expect(scene.entities.size).toBe(3);
  });
});

describe('references inside a prefab', () => {
  /** A turret, and under it the brain whose program aims it. */
  function tankPrefab() {
    const turret = samples.boxEntity('Turret');
    const runner = { ...samples.runnerType.create(), programId: AIM, values: { target: turret.entity.id, speed: 3 } };
    const brain = createEntity('Brain', [runner]);
    nest(turret, brain);
    return {
      tank: prefabWith('Tank', [turret, brain], turret.entity.id),
      turret: turret.entity.id,
      brain: brain.entity.id,
      runner: runner.id,
    };
  }

  it('points a value handed to a program at the copy, not at the id in the asset', () => {
    const { tank, turret, brain } = tankPrefab();
    const host = createEntity('Tank', [
      createPrefabInstance(PREFAB_1),
    ]);
    const { scene } = expandPrefabs(registries, sceneWith([host]), library(tank));

    // The asset's id names nothing in the expanded scene, so every instance was
    // looking up an entity that does not exist.
    expect(findComponent(scene, instancedId(host.entity.id, brain), 'sample.runner')?.values).toEqual({
      target: instancedId(host.entity.id, turret),
      speed: 3,
    });
  });

  it('points at the copy what a prefab says of one it places', () => {
    const { tank, turret, brain, runner } = tankPrefab();
    const variant = prefabVariantOf('Fast Tank', PREFAB_1);
    // As Prefab Mode stores a speed: the whole `values`, whose target has the id
    // it is drawn under there, on a stage where the variant's root is a scene's.
    assertDefined(prefabInstanceOf(variant, variant.root), 'the tank it is based on').overrides = {
      [brain]: { components: { [runner]: { values: { target: instancedId(variant.root, turret), speed: 9 } } } },
    };
    const host = createEntity('Tank', [createPrefabInstance(PREFAB_2)]);
    const { scene } = expandPrefabs(registries, sceneWith([host]), {
      get: (id: AssetId) => (id === PREFAB_1 ? tank : id === PREFAB_2 ? variant : undefined),
    });

    const base = instancedId(host.entity.id, variant.root);
    expect(findComponent(scene, instancedId(base, brain), 'sample.runner')?.values).toEqual({
      target: instancedId(base, turret),
      speed: 9,
    });
  });

  it("leaves what the scene's own override names, on the instance Create Prefab made", () => {
    const { tank, turret, brain, runner } = tankPrefab();
    // It has the id of its prefab's root: the entity stayed in the scene, and
    // went into the file. Only the scene's words are read as the scene's.
    const host = createEntity('Tank');
    host.entity.id = tank.root;
    const values = { target: instancedId(tank.root, turret), leader: tank.root, speed: 9 };
    host.components.push({ ...createPrefabInstance(PREFAB_1), overrides: { [brain]: { components: { [runner]: { values } } } } });
    const { scene } = expandPrefabs(registries, sceneWith([host]), library(tank));

    expect(findComponent(scene, instancedId(tank.root, brain), 'sample.runner')?.values).toEqual(values);
  });

  it('a component in a prefab names the copy of the entity it names', () => {
    const frame = samples.boxEntity('Frame');
    const door = createEntity('Door', [{ ...samples.relayType.create(), targetId: frame.entity.id }]);
    frame.entity.children = [door.entity.id];
    door.entity.parent = frame.entity.id;
    const prefab = prefabWith('Doorway', [frame, door], frame.entity.id);

    const host = createEntity('Doorway', [createPrefabInstance(PREFAB_1)]);
    const { scene } = expandPrefabs(registries, sceneWith([host]), library(prefab));

    const relay = findComponent(scene, instancedId(host.entity.id, door.entity.id), 'sample.relay');
    expect(relay?.targetId).toBe(instancedId(host.entity.id, frame.entity.id));
  });

  it('leaves values that only look like ids alone', () => {
    const prefab = treePrefab();
    const host = instanceOf(prefab);
    const { scene } = expandPrefabs(registries, sceneWith([host]), library(prefab));

    // Names, colours and asset ids are strings too; only an id the prefab
    // itself holds is a reference to one of its entities.
    const trunk = assertDefined(scene.entities.get(instancedId(host.entity.id, prefab.root)), 'the placed trunk');
    expect(trunk.name).toBe('Trunk');
    expect(findComponent(scene, trunk.id, 'sample.box')?.color).toMatch(/^#/);
  });
});

describe('reading an expanded id', () => {
  it('tells a scene entity from one a prefab produced', () => {
    // The predicate the whole editor keys on: whether an edit is a document
    // change or an override, whether Delete applies, whether the hierarchy
    // tints the row.
    expect(splitInstancedId(fixedId('entity', 'abc123'))).toBeNull();
    expect(splitInstancedId(fixedId('entity', 'host/local'))).toEqual({
      owner: fixedId('entity', 'host'),
      local: fixedId('entity', 'local'),
      depth: 1,
    });
  });

  it('counts the prefabs crossed, so a nested entity is not mistaken for an editable one', () => {
    // Depth 2 was placed by a prefab, not by the scene: there is no component in
    // the document to hang an override on, and pretending otherwise would write
    // one that expansion silently ignores.
    expect(splitInstancedId(fixedId('entity', 'host/inner/leaf'))).toEqual({
      owner: fixedId('entity', 'host'),
      local: fixedId('entity', 'inner/leaf'),
      depth: 2,
    });
  });

  it('is nothing for an id with an empty half, which names no entity on either side', () => {
    // The owner, the local path and each prefab crossed on the way are entity
    // ids, and an id is never empty. Split at the first separator, `/x` would
    // have been an instance with no owner.
    expect(splitInstancedId(fixedId('entity', '/x'))).toBeNull();
    expect(splitInstancedId(fixedId('entity', 'host/'))).toBeNull();
    expect(splitInstancedId(fixedId('entity', 'host//leaf'))).toBeNull();
    expect(splitInstancedId(fixedId('entity', 'host/inner/'))).toBeNull();
    expect(instanceOwnerOf(fixedId('entity', '/x'))).toBeNull();
  });

  it('follows what was renamed: the entity itself, else the nearest instance it is reached through', () => {
    const [host, inner, leaf] = [fixedId('entity', 'host'), fixedId('entity', 'host/inner'), fixedId('entity', 'leaf')];
    const [copy, freed] = [fixedId('entity', 'copy'), fixedId('entity', 'freed')];
    const renamed = new Map([
      [host, copy],
      [inner, freed],
    ]);

    expect(renamedId(renamed, host)).toBe(copy);
    expect(renamedId(renamed, instancedId(host, leaf))).toBe(instancedId(copy, leaf));
    expect(renamedId(renamed, inner)).toBe(freed);
    expect(renamedId(renamed, instancedId(inner, leaf))).toBe(instancedId(freed, leaf));
    for (const other of [leaf, instancedId(leaf, host), fixedId('entity', 'hosts/leaf'), fixedId('entity', '/host')]) {
      expect(renamedId(renamed, other)).toBeUndefined();
    }
  });
});

describe('creating a prefab from a scene', () => {
  it('takes the sub-tree and resets the root transform', () => {
    const trunk = samples.boxEntity();
    trunk.entity.transform.position = [7, 0, 3];
    const leaves = samples.boxEntity();
    leaves.entity.parent = trunk.entity.id;
    trunk.entity.children = [leaves.entity.id];

    const prefab = prefabFromEntities('Tree', sceneWith([trunk, leaves]), trunk.entity.id);

    expect(prefab.entities.size).toBe(2);
    expect(prefab.root).toBe(trunk.entity.id);
    // A prefab describes a shape, not a place: one that remembered where it was
    // first made would drop every copy in the same spot.
    expect(prefab.entities.get(trunk.entity.id)?.transform.position).toEqual([0, 0, 0]);
    expect(prefab.entities.get(trunk.entity.id)?.parent).toBeNull();
  });

  it('carries the components of the entities it takes, and nobody else\'s', () => {
    const trunk = samples.boxEntity();
    const leaves = samples.boxEntity();
    leaves.entity.parent = trunk.entity.id;
    trunk.entity.children = [leaves.entity.id];
    const outsider = samples.boxEntity();
    const scene = sceneWith([trunk, leaves, outsider]);

    const prefab = prefabFromEntities('Tree', scene, trunk.entity.id);

    expect([...componentsOfType(prefab, 'sample.box').keys()].sort()).toEqual([trunk.entity.id, leaves.entity.id].sort());
    // Copies, so editing the prefab does not edit the scene it was made from.
    expect(componentsOfType(prefab, 'sample.box').get(trunk.entity.id)).not.toBe(componentsOfType(scene, 'sample.box').get(trunk.entity.id));
    expect(componentsOfType(prefab, 'sample.box').get(trunk.entity.id)).toEqual(componentsOfType(scene, 'sample.box').get(trunk.entity.id));
  });
});

/*
 * A variant is a prefab whose root is an instance of another. Nothing in the
 * expansion knows the word — which is the point: the behaviour everyone wants
 * from variants is what nesting already does.
 */
describe('prefab variants', () => {
  it('is one entity holding an instance of the base', () => {
    const base = treePrefab();
    const variant = prefabVariantOf('Autumn Tree', PREFAB_1);

    expect(variant.entities.size).toBe(1);
    expect(variantBaseOf(variant)).toBe(PREFAB_1);
    // An ordinary prefab is not one, and must not be offered "revert to base".
    expect(variantBaseOf(base)).toBeNull();
  });

  it('draws the base, and follows a change to it', () => {
    const base = treePrefab();
    const variant = prefabVariantOf('Autumn Tree', PREFAB_1);
    const host = createEntity('Tree', [
      createPrefabInstance(PREFAB_2),
    ]);
    const library = {
      get: (id: AssetId) => (id === PREFAB_1 ? base : id === PREFAB_2 ? variant : undefined),
    };

    const names = () =>
      [...expandPrefabs(registries, sceneWith([host]), library).scene.entities.values()].map((e) => e.name);

    expect(names()).toContain('Trunk');

    // Editing the base is the whole reason to make a variant rather than a
    // copy: every variant of it changes too.
    [...base.entities.values()].find((entity) => entity.name === 'Trunk')!.name = 'Bare trunk';
    expect(names()).toContain('Bare trunk');
  });

  it('keeps its own overrides while following everything else', () => {
    const base = treePrefab();
    const variant = prefabVariantOf('Short Tree', PREFAB_1);
    // The override a variant carries lives on its root's instance component —
    // set in Prefab Mode, because a scene cannot reach two prefabs deep.
    const rootInstance = componentsOf(registries, variant, variant.root)[0] as PrefabInstanceComponent;
    rootInstance.overrides = { [base.root]: { transform: { scale: [1, 0.4, 1] } } };

    const host = createEntity('Tree', [
      createPrefabInstance(PREFAB_2),
    ]);
    const { scene } = expandPrefabs(registries, sceneWith([host]), {
      get: (id: AssetId) => (id === PREFAB_1 ? base : id === PREFAB_2 ? variant : undefined),
    });

    const trunk = [...scene.entities.values()].find((entity) => entity.name === 'Trunk')!;
    expect(trunk.transform.scale).toEqual([1, 0.4, 1]);
    // And the base is untouched, so every other variant of it is too.
    expect(base.entities.get(base.root)?.transform.scale).toEqual([1, 1, 1]);
  });
});

describe('editing a prefab as a scene', () => {
  it('round-trips through a scene without changing its identity', () => {
    const prefab = treePrefab();
    const asScene = prefabToScene(prefab);

    expect(asScene.rootOrder).toEqual([prefab.root]);
    expect(asScene.entities.size).toBe(2);

    const back = sceneToPrefab(asScene, prefab);
    // Same id and name: the file is rewritten, not replaced. A new id would
    // orphan every instance in every scene that names this one.
    expect(back.id).toBe(prefab.id);
    expect(back.name).toBe(prefab.name);
    expect(back.root).toBe(prefab.root);
    expect([...back.entities.keys()].sort()).toEqual([...prefab.entities.keys()].sort());
    expect([...componentsOfType(back, 'sample.box').keys()].sort()).toEqual([...componentsOfType(prefab, 'sample.box').keys()].sort());
  });

  it('shares no table with the prefab it was lifted from', () => {
    const prefab = treePrefab();
    const asScene = prefabToScene(prefab);

    // Prefab Mode edits the scene; the asset on disk and in the library is what
    // every instance expands from, and is replaced only when the session ends.
    asScene.components.get('sample.box')?.clear();

    expect(componentsOfType(prefab, 'sample.box').size).toBe(2);
  });

  it('carries an entity added while editing', () => {
    const prefab = treePrefab();
    const asScene = prefabToScene(prefab);
    const added = samples.boxEntity();
    added.entity.parent = prefab.root;
    insertEntity(asScene, added, prefab.root);

    // Adding a child is exactly what Apply cannot do from an instance, and the
    // reason Prefab Mode has to exist at all.
    expect(sceneToPrefab(asScene, prefab).entities.size).toBe(3);
  });
});

/*
 * Overriding something a prefab placed, from the scene that placed the prefab.
 *
 * There is no component in the scene for the room's own placement of the lamp —
 * that lives in the room asset — so the override goes on the scene's instance,
 * keyed by the path to it. Unity's `m_Modifications` reach through nesting the
 * same way.
 */
describe('overriding through nesting', () => {
  function lampPrefab(): PrefabDoc {
    const lamp = samples.boxEntity('Lamp');
    return prefabWith('Lamp', [lamp], lamp.entity.id);
  }

  /** A room whose only child is an instance of the lamp. */
  function roomPrefab(lampAssetId: AssetId): PrefabDoc {
    const floor = samples.boxEntity('Floor');
    const placed = createEntity('Placed lamp', [
      createPrefabInstance(lampAssetId),
    ]);
    placed.entity.parent = floor.entity.id;
    floor.entity.children = [placed.entity.id];
    return prefabWith('Room', [floor, placed], floor.entity.id);
  }

  function setup() {
    const lamp = lampPrefab();
    const room = roomPrefab(LAMP);
    const host = createEntity('Room', [
      createPrefabInstance(ROOM),
    ]);
    const library = {
      get: (id: AssetId) => (id === LAMP ? lamp : id === ROOM ? room : undefined),
    };
    const placed = [...room.entities.values()].find((e) => e.name === 'Placed lamp')!;
    return { lamp, room, host, library, placed };
  }

  it('reaches an entity two prefabs deep, keyed by its path', () => {
    const { lamp, host, library, placed } = setup();
    const instance = host.components[0] as PrefabInstanceComponent;
    instance.overrides = {
      [`${placed.id}${'/'}${lamp.root}`]: { name: 'Broken lamp' },
    };

    const { scene } = expandPrefabs(registries, sceneWith([host]), library);
    const names = [...scene.entities.values()].map((entity) => entity.name);

    // Before this the edit was refused: the scene had nowhere to put it, and
    // the only way in was to change the room asset for every room.
    expect(names).toContain('Broken lamp');
    expect(names).not.toContain('Lamp');
  });

  it('lets the scene win over what the prefab that placed it says', () => {
    const { lamp, host, library, placed } = setup();
    const { room } = setup();
    void room;

    // The room says the lamp it places is dim; this room says it is off.
    const roomDoc = assertDefined(library.get(ROOM), 'the room prefab');
    const placement = componentsOf(registries, roomDoc, placed.id)[0] as PrefabInstanceComponent;
    placement.overrides = { [lamp.root]: { name: 'Dim lamp', visible: true } };

    (host.components[0] as PrefabInstanceComponent).overrides = {
      [`${placed.id}/${lamp.root}`]: { visible: false },
    };

    const { scene } = expandPrefabs(registries, sceneWith([host]), library);
    const built = [...scene.entities.values()].find((entity) => entity.name === 'Dim lamp')!;

    // Nearest layer first, outermost last: the room's rename survives because
    // the scene said nothing about the name, and the scene's `visible` wins
    // because it is further out.
    expect(built.visible).toBe(false);
  });

  it('leaves other rooms alone', () => {
    const { lamp, host, library, placed } = setup();
    (host.components[0] as PrefabInstanceComponent).overrides = {
      [`${placed.id}/${lamp.root}`]: { name: 'Broken lamp' },
    };
    const other = createEntity('Room', [
      createPrefabInstance(ROOM),
    ]);

    const { scene } = expandPrefabs(registries, sceneWith([host, other]), library);
    const names = [...scene.entities.values()].map((entity) => entity.name);

    // The whole point of an override rather than an edit to the asset.
    expect(names).toContain('Broken lamp');
    expect(names).toContain('Lamp');
  });
});

describe('leaving prefab mode', () => {
  it('adopts anything added beside the root', () => {
    const prefab = treePrefab();
    const asScene = prefabToScene(prefab);

    // `Add ▸ Cube` in Prefab Mode puts the cube beside the root, because a
    // scene has many roots and a prefab has one. Written out as it stood, the
    // cube would be an entity nothing parents and nothing ever draws.
    const added = samples.boxEntity();
    insertEntity(asScene, added);

    const back = sceneToPrefab(asScene, prefab);
    expect(back.entities.get(added.entity.id)?.parent).toBe(prefab.root);
    expect(back.entities.get(prefab.root)?.children).toContain(added.entity.id);
    expect(back.entities.size).toBe(3);
  });

  it('leaves a prefab that already had one root alone', () => {
    const prefab = treePrefab();
    const back = sceneToPrefab(prefabToScene(prefab), prefab);

    expect(back.entities.get(prefab.root)?.children).toEqual(
      prefab.entities.get(prefab.root)?.children,
    );
  });
});
