import {
  assertDefined,
  cameraType,
  colliderType,
  componentsOf,
  createColliderShape,
  createEmptyScene,
  createEntity,
  createLight,
  createMeshEntity,
  createModelEntity,
  createPrefabInstance,
  defaultSettings,
  emptyManifest,
  findComponent,
  fixedId,
  instancedId,
  jointType,
  noOverrides,
  prefabInstanceOf,
  putComponent,
  readDocument,
  rigidbodyType,
  scriptType,
  serializeScene,
  unwrap,
  waterType,
  writeDocument,
  type AssetEntry,
  type AssetId,
  type ColliderComponent,
  type ComponentId,
  type EntityId,
  type EntityTemplate,
  type PrefabDoc,
  type PrefabInstanceComponent,
  type PrefabOverride,
  prefabKind,
} from '@three-studio/core';
import { AssetCache } from '@three-studio/runtime/assets/AssetCache';
import { NULL_ASSET_RESOLVER } from '@three-studio/runtime/assets/AssetResolver';
import { CameraClaims } from '@three-studio/runtime/world/cameras';
import { SunService } from '@three-studio/runtime/world/sun';
import { SceneBinder } from '@three-studio/runtime/SceneBinder';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as samples from '../../../test/samples/core';
import { nest, prefabWith, sceneWith } from '../../core/test/fixtures';
import {
  addComponentWithDependencies,
  addEntity,
  duplicateSelection,
  deleteSelection,
  groupSelection,
  removeComponent,
  renameEntity,
  reparentEntity,
  setComponentNestedField,
  setEntityVisible,
  setTransform,
} from '../src/commands/sceneCommands';
import { createPrefabFromEntity, instantiatePrefab, unpackPrefabInstance } from '../src/commands/prefabCommands';
import { fitColliderToMesh } from '../src/components/collider/fit';
import {
  activeDocument,
  pruneSelection,
  selectCanRedo,
  selectCanUndo,
  selectDirty,
  selectRedoLabel,
  selectSceneUnsaved,
  selectSelection,
  selectUndoLabel,
  selectWindowUnsaved,
  type Changes,
} from '../src/services/documents';
import { Selection } from '../src/state/selection';
import { builtInRegistries } from './registries';
import { watchUnsaved } from '../src/state/unsaved';
import { savingInto, seed, testHost, testServices, seedDocuments } from './services';
import { StudioTime } from '@three-studio/runtime/time/StudioTime';
import { createNotificationsService } from '../src/services/notifications';
import type { EditorServices } from '../src/services/services';

const registries = builtInRegistries();
samples.activate(registries);
/** The window's services, its documents loaded afresh before each test. */
const services = testServices({ registries });
const { documents } = services;
/** Toasts nobody reads: the tests that read one make their own. */
const quiet = () => createNotificationsService();

/** A selection over the scene as it is drawn, for commands that take one. */
const sel = (ids: readonly EntityId[]) => Selection.of(ids, documents.expanded().scene);

/** The scene's record: its history, its revisions, its selection. */
const record = () => documents.store.getState().scene;
const scene = () => documents.content();
const dirty = () => selectDirty(documents.store.getState());
const selection = () => selectSelection(documents.store.getState());
/** The entities a change names, where it names them rather than everything. */
const named = (changes: Changes): ReadonlySet<EntityId> => {
  if (changes.entities === '*') throw new Error('the change names everything');
  return changes.entities;
};
/** The scene's entity of that name: a gesture that copies gives ids of its own making. */
const copyOf = (name: string): EntityId =>
  assertDefined([...scene().entities.values()].find((entity) => entity.name === name)?.id, `the entity called "${name}"`);
const LID = fixedId('entity', 'lid');
const GONE = fixedId('entity', 'gone');

beforeEach(() => {
  documents.load(createEmptyScene());
  seedDocuments(services.assets, prefabKind, new Map());
});

/*
 * The document store is the piece everything else is derived from: undo, save,
 * the play-mode snapshot and the web export all assume the scene is a plain
 * value edited through patches. These tests pin that contract down.
 */
describe('what the document refuses to take', () => {
  it('drops a number that is not one, rather than storing it', () => {
    // `NaN` costs nothing to write and everything to find. It survives into the
    // saved file as `null` — that is what `JSON.stringify` does with it — and
    // until then every comparison against it answers `false`, so a sound whose
    // blend was `NaN` was neither 2D nor 3D and nothing anywhere reported a
    // fault.
    //
    // It arrived through a live control. Dragging that blend to zero changed
    // `inspectorSignature`, which rebuilds the pane *mid-drag*; Tweakpane keeps
    // its `mousemove` and `mouseup` on the document until the button comes up,
    // so the disposed slider took one more reading from an element no longer in
    // the layout — width zero — and mapped the pointer with a division of zero
    // by zero.
    const component = samples.beaconType.create();
    const entityId = addEntity(documents, createEntity('Beacon', [component]));

    setComponentNestedField(documents, registries, quiet(), entityId, component.id, ['strength'], 0);
    expect(read(entityId, component.id).strength).toBe(0);

    setComponentNestedField(documents, registries, quiet(), entityId, component.id, ['strength'], Number.NaN);
    setComponentNestedField(documents, registries, quiet(), entityId, component.id, ['strength'], Number.POSITIVE_INFINITY);

    expect(read(entityId, component.id).strength).toBe(0);
  });

  it('leaves every ordinary number alone, including zero and the negatives', () => {
    // The guard must be about *finiteness* and nothing else. A refusal that also
    // caught 0 would make half the fields in the inspector unusable.
    const component = samples.beaconType.create();
    const entityId = addEntity(documents, createEntity('Beacon', [component]));

    for (const value of [0, -1200, 0.001, 1]) {
      setComponentNestedField(documents, registries, quiet(), entityId, component.id, ['heading'], value);
      expect(read(entityId, component.id).heading).toBe(value);
    }
  });
});

function read(entityId: EntityId, componentId: string): samples.BeaconComponent {
  const found = componentsOf(registries, scene(), entityId).find((c) => c.id === componentId);
  if (found?.type !== 'sample.beacon') throw new Error('no beacon');
  return found;
}

describe('document store', () => {
  it('adds an entity and undoes it', () => {
    const cube = createMeshEntity('box');
    addEntity(documents, cube);
    expect(scene().entities.get(cube.entity.id)?.name).toBe('Cube');
    expect(scene().rootOrder).toContain(cube.entity.id);

    documents.undo();
    expect(scene().entities.get(cube.entity.id)).toBeUndefined();
    expect(scene().rootOrder).not.toContain(cube.entity.id);

    documents.redo();
    expect(scene().entities.get(cube.entity.id)?.name).toBe('Cube');
  });

  it('records a label per history entry', () => {
    addEntity(documents, createMeshEntity('sphere'));
    expect(selectUndoLabel(documents.store.getState())).toBe('Add Sphere');
    documents.undo();
    expect(selectRedoLabel(documents.store.getState())).toBe('Add Sphere');
  });

  it('deletes a subtree and restores it whole', () => {
    const parent = createEntity('Parent');
    const child = createEntity('Child');
    addEntity(documents, parent);
    addEntity(documents, child, parent.entity.id);

    expect(scene().entities.get(parent.entity.id)?.children).toEqual([child.entity.id]);

    deleteSelection(documents, quiet(), sel([parent.entity.id]));
    expect(scene().entities.get(parent.entity.id)).toBeUndefined();
    // A deleted parent must take its descendants with it, not orphan them.
    expect(scene().entities.get(child.entity.id)).toBeUndefined();

    documents.undo();
    expect(scene().entities.get(child.entity.id)?.parent).toBe(parent.entity.id);
    expect(scene().entities.get(parent.entity.id)?.children).toEqual([child.entity.id]);
  });

  it('deletes a hundred of two hundred in one entry, and an undo puts each back in its place', () => {
    const parent = createEntity('Parent');
    addEntity(documents, parent);
    const children = Array.from({ length: 200 }, (_, i) => addEntity(documents, createEntity(`Child ${i}`), parent.entity.id));
    const before = scene();

    deleteSelection(documents, quiet(), sel(children.filter((_, index) => index % 2 === 0)));
    expect(scene().entities.get(parent.entity.id)?.children).toEqual(children.filter((_, index) => index % 2 === 1));

    documents.undo();
    expect(scene()).toEqual(before);
  });

  it('reparents and unparents', () => {
    const a = createEntity('A');
    const b = createEntity('B');
    addEntity(documents, a);
    addEntity(documents, b);

    reparentEntity(documents, quiet(), b.entity.id, a.entity.id);
    expect(scene().entities.get(b.entity.id)?.parent).toBe(a.entity.id);
    expect(scene().rootOrder).toEqual([a.entity.id]);

    reparentEntity(documents, quiet(), b.entity.id, null);
    expect(scene().entities.get(b.entity.id)?.parent).toBeNull();
    expect(scene().rootOrder).toEqual([a.entity.id, b.entity.id]);
  });

  it('refuses to reparent an entity under its own descendant', () => {
    const parent = createEntity('Parent');
    const child = createEntity('Child');
    addEntity(documents, parent);
    addEntity(documents, child, parent.entity.id);

    reparentEntity(documents, quiet(), parent.entity.id, child.entity.id);

    // The move is rejected outright: allowing it would detach the subtree from
    // the scene with no way to reach it again.
    expect(scene().entities.get(parent.entity.id)?.parent).toBeNull();
    expect(scene().entities.get(child.entity.id)?.parent).toBe(parent.entity.id);
  });

  it('collapses a coalesced drag into one undo step', () => {
    const cube = createMeshEntity('box');
    addEntity(documents, cube);
    const historyAfterAdd = record().past.length;

    for (let step = 1; step <= 20; step++) {
      setTransform(documents, registries, cube.entity.id, { position: [step, 0, 0] }, { coalesceKey: `drag:${cube.entity.id}` });
    }

    expect(record().past.length).toBe(historyAfterAdd + 1);
    expect(scene().entities.get(cube.entity.id)?.transform.position).toEqual([20, 0, 0]);

    // One undo must return to where the gesture started, not to step 19.
    documents.undo();
    expect(scene().entities.get(cube.entity.id)?.transform.position).toEqual([0, 0.5, 0]);
  });

  it('starts a new history entry when the coalesce key changes', () => {
    const cube = createMeshEntity('box');
    addEntity(documents, cube);
    const base = record().past.length;

    setTransform(documents, registries, cube.entity.id, { position: [1, 0, 0] }, { coalesceKey: 'drag:a' });
    setTransform(documents, registries, cube.entity.id, { position: [2, 0, 0] }, { coalesceKey: 'drag:b' });

    expect(record().past.length).toBe(base + 2);
  });

  it('tracks which entities the binder must re-read', () => {
    const cube = createMeshEntity('box');
    addEntity(documents, cube);
    const seen = documents.changesSince(0).revision;

    renameEntity(documents, registries, cube.entity.id, 'Renamed');
    expect([...named(documents.changesSince(seen))]).toEqual([cube.entity.id]);
  });

  it('duplicates a subtree under a fresh set of ids', () => {
    const parent = createEntity('Parent');
    const child = createEntity('Child');
    addEntity(documents, parent);
    addEntity(documents, child, parent.entity.id);

    duplicateSelection(documents, registries, sel([parent.entity.id]));

    const roots = scene().rootOrder;
    expect(roots).toHaveLength(2);
    const copyId = roots.find((id) => id !== parent.entity.id);
    const copy = copyId === undefined ? undefined : scene().entities.get(copyId);

    expect(copy?.name).toBe('Parent (1)');
    expect(copy?.children).toHaveLength(1);
    expect(copy?.children[0]).not.toBe(child.entity.id);
  });

  it('names the copies of roots called alike one after another', () => {
    const cubes = [createMeshEntity('box'), createMeshEntity('box'), createMeshEntity('box')].map((cube) =>
      addEntity(documents, cube),
    );

    duplicateSelection(documents, registries, sel(cubes));

    expect(scene().rootOrder.map((id) => scene().entities.get(id)?.name)).toEqual([
      'Cube',
      'Cube',
      'Cube',
      'Cube (1)',
      'Cube (2)',
      'Cube (3)',
    ]);
  });

  it('takes the Duplicate of several subtrees back exactly with its undo, and redoes it exactly', () => {
    const parent = createEntity('Parent');
    const child = createEntity('Child');
    const lone = createMeshEntity('box');
    addEntity(documents, parent);
    addEntity(documents, child, parent.entity.id);
    addEntity(documents, lone);
    const before = scene();

    duplicateSelection(documents, registries, sel([parent.entity.id, lone.entity.id]));
    const after = scene();
    expect(serializeScene(registries, after)).not.toBe(serializeScene(registries, before));

    documents.undo();
    expect(scene()).toEqual(before);
    expect(serializeScene(registries, scene())).toBe(serializeScene(registries, before));

    documents.redo();
    expect(scene()).toEqual(after);
    expect(serializeScene(registries, scene())).toBe(serializeScene(registries, after));
  });

  it('names the copy of a copy by the next name that is free', () => {
    const cube = addEntity(documents, createMeshEntity('box'));
    duplicateSelection(documents, registries, sel([cube]));
    const first = assertDefined(scene().rootOrder[1], 'the first copy');

    duplicateSelection(documents, registries, sel([first]));

    expect(scene().rootOrder.map((id) => scene().entities.get(id)?.name)).toEqual(['Cube', 'Cube (1)', 'Cube (2)']);
  });

  it('counts the name of an entity nested under another as taken', () => {
    const cube = addEntity(documents, createEntity('Cube'));
    addEntity(documents, createEntity('Cube (1)'), cube);

    duplicateSelection(documents, registries, sel([cube]));

    const copy = assertDefined(scene().rootOrder[1], 'the copy');
    expect(scene().entities.get(copy)?.name).toBe('Cube (2)');
  });

  it('clears history when a new document replaces the current one', () => {
    addEntity(documents, createMeshEntity('box'));
    expect(selectCanUndo(documents.store.getState())).toBe(true);

    documents.load(createEmptyScene());
    expect(selectCanUndo(documents.store.getState())).toBe(false);
    expect(dirty()).toBe(false);
  });
});

/*
 * What one user action has to carry: the document change, the selection that
 * goes with it, and what it means for the file on disk. It used to be three
 * independent writes across two stores, of which undo took back one.
 */
describe('what a transaction carries', () => {
  it('leaves no selection pointing at an entity undo has removed', () => {
    const cube = createMeshEntity('box');
    addEntity(documents, cube);
    expect(selection()).toEqual([cube.entity.id]);

    documents.undo();

    // The selection used to be set after `mutate`, so no entry described it
    // and undo could not take it back — the gizmo then asked the binder for an
    // object that no longer existed.
    expect(selection()).toEqual([]);

    documents.redo();
    expect(selection()).toEqual([cube.entity.id]);
  });

  it('puts back what was selected before a delete', () => {
    const keep = createMeshEntity('box');
    const gone = createMeshEntity('sphere');
    addEntity(documents, keep);
    addEntity(documents, gone);
    documents.select([keep.entity.id, gone.entity.id]);

    deleteSelection(documents, quiet(), sel([gone.entity.id]));
    expect(selection()).toEqual([keep.entity.id]);

    documents.undo();
    expect(selection()).toEqual([keep.entity.id, gone.entity.id]);
  });

  it('selects the copies a duplicate produced, and only inside its own entry', () => {
    const cube = createMeshEntity('box');
    addEntity(documents, cube);

    duplicateSelection(documents, registries, sel([cube.entity.id]));
    const copies = selection();
    expect(copies).toHaveLength(1);
    expect(copies[0]).not.toBe(cube.entity.id);

    // The ids only exist once the recipe has run, which is what the function
    // form of `select` is for.
    documents.undo();
    expect(selection()).toEqual([cube.entity.id]);
  });

  it('drops a selected id the scene no longer holds', () => {
    const parent = createEntity('Parent');
    const child = createEntity('Child');
    addEntity(documents, parent);
    addEntity(documents, child, parent.entity.id);
    documents.select([child.entity.id]);

    // The child goes with its parent, and nothing named it in the command.
    deleteSelection(documents, quiet(), sel([parent.entity.id]));
    expect(selection()).toEqual([]);
  });

  it('keeps a selection made inside a prefab instance', () => {
    const host = createEntity('Host');
    addEntity(documents, host);
    const produced = instancedId(host.entity.id, fixedId('entity', 'root'));
    documents.select([produced]);

    renameEntity(documents, registries, host.entity.id, 'Renamed');

    // An expanded id is not in `scene.entities` and pruning against the document
    // alone would clear every selection made inside a prefab.
    expect(selection()).toEqual([produced]);
  });

  it('reaches the start of a gesture in one undo, selection included', () => {
    const cube = createMeshEntity('box');
    addEntity(documents, cube);
    documents.select([cube.entity.id]);

    for (let step = 1; step <= 5; step++) {
      setTransform(documents, registries, cube.entity.id, { position: [step, 0, 0] }, { coalesceKey: `drag:${cube.entity.id}` });
    }

    documents.undo();
    expect(scene().entities.get(cube.entity.id)?.transform.position).toEqual([0, 0.5, 0]);
    expect(selection()).toEqual([cube.entity.id]);
  });
});

describe('knowing whether the work is saved', () => {
  it('comes back clean when undo reaches the last save', () => {
    addEntity(documents, createMeshEntity('box'));
    documents.sceneSaved(record().revision);
    expect(dirty()).toBe(false);

    addEntity(documents, createMeshEntity('sphere'));
    expect(dirty()).toBe(true);

    // A boolean could not do this: it had no way back down, so undoing to the
    // save point left the document marked modified for ever.
    documents.undo();
    expect(dirty()).toBe(false);

    documents.redo();
    expect(dirty()).toBe(true);
  });

  it('is clean after loading a document, whatever came before', () => {
    addEntity(documents, createMeshEntity('box'));
    documents.load(createEmptyScene());
    expect(dirty()).toBe(false);
  });

  /*
   * What Save As does once the copy's file holds the document under the copy's
   * id and name. An undo entry would put the original's id back into that file
   * at a later save — two files claiming one scene — and none of the counters
   * may move: the work is exactly as saved as it was, and nothing on screen
   * draws either field.
   */
  it("takes a scene's identity as no edit, and as no change to what is saved", () => {
    addEntity(documents, createMeshEntity('box'));
    const seen = documents.changesSince(0).revision;
    const { past, revision, savedRevision } = record();
    const { structureRevision, componentRevision } = documents.store.getState();

    documents.adoptIdentity({ id: fixedId('scene', 'c'), name: 'Copy' });

    expect(scene().id).toBe('c');
    expect(scene().name).toBe('Copy');
    expect(record().past).toBe(past);
    expect(record()).toMatchObject({ revision, savedRevision });
    expect(documents.store.getState()).toMatchObject({ structureRevision, componentRevision });
    expect(dirty()).toBe(true);
    const changes = documents.changesSince(seen);
    expect(named(changes).size).toBe(0);
    expect(changes.environment).toBe(false);
    expect(changes.revision).toBe(seen);

    documents.undo();
    expect([...scene().entities.keys()]).toEqual([]);
    expect(scene().id).toBe('c');
    expect(scene().name).toBe('Copy');
  });
});

/*
 * The compaction that keeps a long drag from carrying six hundred patch pairs.
 * This is the part where a mistake breaks undo subtly, so the property
 * test below is the real check and these pin the shape.
 */
describe('bounding a coalesced entry', () => {
  it('collapses repeated writes to one path', () => {
    const cube = createMeshEntity('box');
    addEntity(documents, cube);

    for (let step = 1; step <= 100; step++) {
      setTransform(documents, registries, cube.entity.id, { position: [step, 0, 0] }, { coalesceKey: 'drag' });
    }

    const entry = record().past.at(-1);
    // One write per axis of `position`, not one per frame.
    expect(entry?.patches.length).toBeLessThanOrEqual(4);
    expect(entry?.inverse.length).toBeLessThanOrEqual(4);

    expect(scene().entities.get(cube.entity.id)?.transform.position).toEqual([100, 0, 0]);
    documents.undo();
    expect(scene().entities.get(cube.entity.id)?.transform.position).toEqual([0, 0.5, 0]);
    documents.redo();
    expect(scene().entities.get(cube.entity.id)?.transform.position).toEqual([100, 0, 0]);
  });

  it('leaves a patch set that is not all replaces alone', () => {
    addEntity(documents, createEntity('A'));

    // Two inserts at the same index, coalesced. Both patches are `add` on
    // `rootOrder/0` — the same path — and merging by path would keep one and
    // lose an entity. An `add` or `remove` on an array moves the indices around
    // it, so it does not merge the way a `replace` does.
    for (let step = 0; step < 2; step++) {
      const extra = createEntity(`Extra ${step}`);
      documents.mutate(
        'Insert',
        (draft) => {
          draft.entities.set(extra.entity.id, extra.entity);
          draft.rootOrder.splice(0, 0, extra.entity.id);
        },
        { coalesceKey: 'insert' },
      );
    }

    expect(scene().rootOrder).toHaveLength(3);
    const entry = record().past.at(-1);
    expect(entry?.patches.filter((patch) => patch.op !== 'replace').length).toBeGreaterThan(0);

    documents.undo();
    expect(scene().rootOrder).toHaveLength(1);
    documents.redo();
    expect(scene().rootOrder).toHaveLength(3);
  });
});

/*
 * The synchronisation channel.
 *
 * It replaced a drained buffer: `clearDirtyEntities()` was a global `set()`, so
 * the first consumer to run emptied the information for every other one. With a
 * single viewport nothing broke — and a second one, or a panel dockview
 * remounts, was impossible by construction.
 */
describe('asking what changed since', () => {
  it('names the entity that gets a type\'s first component, and does not answer with everything', () => {
    const cube = createMeshEntity('box');
    const other = createMeshEntity('sphere');
    addEntity(documents, cube);
    addEntity(documents, other);
    const seen = documents.changesSince(0).revision;

    // No light in the document yet, so this adds the lights' table itself. Read
    // as a replaced table it was a full reconcile of the scene for one light.
    documents.mutate('Add light', (draft) => putComponent(draft, cube.entity.id, createLight('point')));

    expect(documents.changesSince(seen).entities).toEqual(new Set([cube.entity.id]));
  });

  it('gives two consumers their own delta, independently', () => {
    const a = createMeshEntity('box');
    const b = createMeshEntity('sphere');
    addEntity(documents, a);
    addEntity(documents, b);

    // Two consumers at the same point. Renames rather than adds, because an add
    // writes `rootOrder` and that is still a `'*'` — see the note below.
    const first = documents.changesSince(0).revision;
    const second = first;

    renameEntity(documents, registries, b.entity.id, 'First change');
    const forFirst = documents.changesSince(first);
    expect([...named(forFirst)]).toEqual([b.entity.id]);

    renameEntity(documents, registries, a.entity.id, 'Second change');

    // The consumer that never read is still owed both, and the other one's read
    // took nothing away from it. Under the old drained buffer it would have been
    // owed nothing at all.
    const ids = named(documents.changesSince(second));
    expect([...ids].sort()).toEqual([a.entity.id, b.entity.id].sort());
  });

  /*
   * Adding or removing at the root writes `rootOrder`, which used to be answered
   * with `'*'` — so the commonest gesture in the editor degenerated into a full
   * reconcile of the scene.
   */
  it('names only what was added, not the whole scene', () => {
    addEntity(documents, createMeshEntity('box'));
    const seen = documents.changesSince(0).revision;

    const added = createMeshEntity('sphere');
    addEntity(documents, added);
    expect([...named(documents.changesSince(seen))]).toEqual([added.entity.id]);
  });

  it('names only what was deleted', () => {
    const keep = createMeshEntity('box');
    const gone = createMeshEntity('sphere');
    addEntity(documents, keep);
    addEntity(documents, gone);
    const seen = documents.changesSince(0).revision;

    deleteSelection(documents, quiet(), sel([gone.entity.id]));

    // `rootOrder` names nothing: it is an ordering, and it decides what the
    // hierarchy lists rather than what is drawn. What left is named by the
    // `entities.<id>` removal in the same mutation.
    expect([...named(documents.changesSince(seen))]).toEqual([gone.entity.id]);
  });

  it('reports a pure reorder as structural but touching nothing', () => {
    const a = createMeshEntity('box');
    const b = createMeshEntity('sphere');
    addEntity(documents, a);
    addEntity(documents, b);
    const seen = documents.changesSince(0).revision;
    const structure = documents.store.getState().structureRevision;

    documents.mutate('Reorder', (draft) => {
      draft.rootOrder.reverse();
    });

    // The hierarchy has to redraw its list; the binder has nothing to do, since
    // the order of `rootOrder` changes nothing about the scene graph.
    expect(named(documents.changesSince(seen)).size).toBe(0);
    expect(documents.store.getState().structureRevision).toBeGreaterThan(structure);
  });

  it('says nothing changed when nothing has', () => {
    addEntity(documents, createMeshEntity('box'));
    const seen = documents.changesSince(0).revision;

    const again = documents.changesSince(seen);
    expect(named(again).size).toBe(0);
    expect(again.environment).toBe(false);
    expect(again.revision).toBe(seen);
  });

  it('answers a consumer that has fallen too far behind with everything', () => {
    const cube = createMeshEntity('box');
    addEntity(documents, cube);
    const stale = documents.changesSince(0).revision;

    // More than the ring holds. Merging that many deltas costs more than one
    // full reconcile, so the useful answer is "re-read".
    for (let step = 0; step < 300; step++) renameEntity(documents, registries, cube.entity.id, `Name ${step}`);

    expect(documents.changesSince(stale).entities).toBe('*');
  });

  it('reports the environment apart from the entities', () => {
    addEntity(documents, createMeshEntity('box'));
    const seen = documents.changesSince(0).revision;

    documents.mutate('Fog', (draft) => {
      draft.environment.fogEnabled = true;
    });

    const changes = documents.changesSince(seen);
    expect(changes.environment).toBe(true);
    expect(named(changes).size).toBe(0);
  });

  it('tells everyone to re-read when a document is loaded', () => {
    addEntity(documents, createMeshEntity('box'));
    const seen = documents.changesSince(0).revision;

    documents.load(createEmptyScene());

    // A delta cannot express "this is a different document".
    expect(documents.changesSince(seen).entities).toBe('*');
  });

  it('carries an undo like any other change', () => {
    const cube = createMeshEntity('box');
    addEntity(documents, cube);
    renameEntity(documents, registries, cube.entity.id, 'Renamed');
    const seen = documents.changesSince(0).revision;
    const marker = record().revision;

    documents.undo();

    // The log's counter climbs while the save marker goes back down: two ideas,
    // two numbers. Sharing one would make an undo look like a rewind of the log,
    // and every consumer would miss the change.
    const changes = documents.changesSince(seen);
    expect(changes.revision).toBeGreaterThan(seen);
    expect(record().revision).toBeLessThan(marker);
    expect([...named(changes)]).toEqual([cube.entity.id]);
  });
});

/*
 * Two counters, because the panels want opposite answers.
 *
 * A component lives in `scene.components`, not in its entity, so nothing about
 * an `EntityDoc` moves when one is added, edited or removed. The Inspector had
 * no signal at all and showed a freshly added component only once something
 * else happened to wake it; the hierarchy had one that fired far too often and
 * rebuilt a full walk of the scene on every frame of a slider drag.
 */
describe('revision counters', () => {
  const revisions = () => {
    const state = documents.store.getState();
    return { structure: state.structureRevision, component: state.componentRevision };
  };

  const meshComponentId = (entityId: EntityId) =>
    assertDefined(
      componentsOf(registries, scene(), entityId).find((component) => component.type === 'mesh'),
      'its mesh',
    ).id;

  it('counts a value written inside a component as a component change only', () => {
    const cube = createMeshEntity('box');
    addEntity(documents, cube);
    const componentId = meshComponentId(cube.entity.id);
    const before = revisions();

    setComponentNestedField(documents, registries, quiet(), cube.entity.id, componentId, ['material', 'roughness'], 0.3);

    // The hierarchy lists nothing that moved — a roughness is not a row, not an
    // icon and not a name.
    expect(revisions().structure).toBe(before.structure);
    expect(revisions().component).toBeGreaterThan(before.component);
  });

  it('counts adding a component as both', () => {
    const cube = createMeshEntity('box');
    addEntity(documents, cube);
    const before = revisions();

    addComponentWithDependencies(documents, registries, cube.entity.id, 'light');

    // Both, and the hierarchy half is earned: `iconFor` picks the row's icon
    // from which components the entity carries.
    expect(revisions().structure).toBeGreaterThan(before.structure);
    expect(revisions().component).toBeGreaterThan(before.component);
  });

  it('counts removing a component as both', () => {
    const cube = createMeshEntity('box');
    addEntity(documents, cube);
    const componentId = meshComponentId(cube.entity.id);
    const before = revisions();

    removeComponent(documents, cube.entity.id, componentId);

    expect(revisions().structure).toBeGreaterThan(before.structure);
    expect(revisions().component).toBeGreaterThan(before.component);
  });

  it('counts a transform as neither', () => {
    const cube = createMeshEntity('box');
    addEntity(documents, cube);
    const before = revisions();

    setTransform(documents, registries, cube.entity.id, { position: [1, 2, 3] });

    // The one edit that changes nothing anyone lists, which is what makes a
    // gizmo drag free for both panels.
    expect(revisions()).toEqual(before);
  });

  it('moves the component counter on undo, so a taken-back edit reaches the panel', () => {
    const cube = createMeshEntity('box');
    addEntity(documents, cube);
    const componentId = meshComponentId(cube.entity.id);
    setComponentNestedField(documents, registries, quiet(), cube.entity.id, componentId, ['material', 'roughness'], 0.3);
    const before = revisions();

    documents.undo();

    // Without this the Inspector went on showing the value that had just been
    // taken back: no dependency it watched could move on a component write.
    expect(revisions().component).toBeGreaterThan(before.component);
  });
});

describe('components that cannot sit together', () => {
  it('refuses a mesh on an entity already drawing a model', () => {
    const model = createModelEntity(fixedId('asset', 'chair'), 'Chair');
    addEntity(documents, model);

    addComponentWithDependencies(documents, registries, model.entity.id, 'mesh');

    // Both draw, both hang from the same container, and both get drawn — so
    // "Add Component ▸ Mesh" on an import used to put a grey 1×1×1 box through
    // it, which reads as the model having been duplicated.
    expect(componentsOf(registries, scene(), model.entity.id).map((c) => c.type)).toEqual(['model']);
  });

  it('refuses a model on an entity already drawing a mesh', () => {
    const cube = createMeshEntity('box');
    addEntity(documents, cube);

    // The table is read both ways round, so neither order has to be written out.
    addComponentWithDependencies(documents, registries, cube.entity.id, 'model');

    expect(componentsOf(registries, scene(), cube.entity.id).map((c) => c.type)).toEqual(['mesh']);
  });

  it('refuses a second Camera, which only the menu used to refuse', () => {
    // The menu was one caller: a shortcut or a script reaching the command
    // could add the second one it never offered.
    const eye = addEntity(documents, createEntity('Eye', [cameraType.create()]));

    addComponentWithDependencies(documents, registries, eye, 'camera');

    expect(componentsOf(registries, scene(), eye).map((c) => c.type)).toEqual(['camera']);
  });

  it('adds a second Collider and a second Script, which stack', () => {
    const crate = addEntity(documents, createEntity('Crate', [colliderType.create(), scriptType.create()]));

    addComponentWithDependencies(documents, registries, crate, 'collider');
    addComponentWithDependencies(documents, registries, crate, 'script');

    expect(componentsOf(registries, scene(), crate).map((c) => c.type)).toEqual(['collider', 'collider', 'script', 'script']);
  });
});

/*
 * Adding a player controller brings a collider and a body with it, and what
 * those two come out as is the difference between a character and a curiosity.
 *
 * The defect this pins: the companion collider was whatever
 * `createColliderFor` returns with nothing to measure — a 1 m box, centred on
 * the origin because that is where physics centres a shape. Paired with an eye
 * height of 1.7 it put the camera at 2.2 m above the floor on a character one
 * metre tall, and nothing in the Inspector accounted for the difference.
 */
describe('the companions a player controller brings', () => {
  it('shapes a bare entity into a person rather than a metre cube', () => {
    const empty = createEntity('Player');
    addEntity(documents, empty);

    addComponentWithDependencies(documents, registries, empty.entity.id, 'playerController');

    const collider = findComponent(scene(), empty.entity.id, 'collider');
    // 1.70 m standing, so the origin sits 0.85 m up and the 1.6 m default eye
    // height lands where an eye belongs.
    expect(collider).toMatchObject({ shape: { kind: 'capsule', radius: 0.3, height: 1.7 } });

    const player = findComponent(scene(), empty.entity.id, 'playerController');
    expect(player?.eyeHeight).toBe(1.6);
    expect(player?.fov).toBe(70);
    // Nothing is drawn until somebody touches the screen, so a desktop build
    // is exactly what it always was and a phone gets sticks without a setting.
    expect(player?.touchControls).toBe('auto');
  });

  it('keeps the shape guessed from a mesh the author can see', () => {
    // A player built on a sphere is unusual, and it is still the author's
    // sphere: a guess measured against something on screen beats a default.
    const ball = createMeshEntity('sphere');
    addEntity(documents, ball);

    addComponentWithDependencies(documents, registries, ball.entity.id, 'playerController');

    expect(findComponent(scene(), ball.entity.id, 'collider')).toMatchObject({
      shape: { kind: 'sphere' },
    });
  });

  it('still gives the body a kinematic type', () => {
    // Unchanged, and asserted beside the new rule because both live in the same
    // loop: a character is moved by the controller, so forces must not fight it.
    const empty = createEntity('Player');
    addEntity(documents, empty);

    addComponentWithDependencies(documents, registries, empty.entity.id, 'playerController');

    expect(findComponent(scene(), empty.entity.id, 'rigidbody')).toMatchObject({
      bodyType: 'kinematicPosition',
    });
  });
});

/*
 * A Rigid Body brings a Collider so that it does not pass through the world, and
 * a body whose colliders are on its children has one already: it rides them.
 */
describe('the companions a rigid body brings', () => {
  /** An empty entity "Cart", in the document, with these under it. */
  function cartOver(...children: ReturnType<typeof createEntity>[]): EntityId {
    const cart = addEntity(documents, createEntity('Cart'));
    for (const child of children) addEntity(documents, child, cart);
    return cart;
  }

  const withCollider = () => {
    const wheel = createMeshEntity('sphere');
    wheel.components.push(colliderType.create());
    return wheel;
  };

  it('brings no Collider to an entity whose children carry them', () => {
    const cart = cartOver(withCollider(), withCollider());

    addComponentWithDependencies(documents, registries, cart, 'rigidbody');

    expect(componentsOf(registries, scene(), cart).map((c) => c.type)).toEqual(['rigidbody']);
  });

  it('still brings one to an entity with nothing to collide with', () => {
    const cart = cartOver(createMeshEntity('sphere'));

    addComponentWithDependencies(documents, registries, cart, 'rigidbody');

    expect(componentsOf(registries, scene(), cart).map((c) => c.type)).toEqual(['rigidbody', 'collider']);
  });

  it('counts no child that has a body of its own', () => {
    const trailer = withCollider();
    trailer.components.push(rigidbodyType.create());
    const cart = cartOver(trailer);

    addComponentWithDependencies(documents, registries, cart, 'rigidbody');

    expect(componentsOf(registries, scene(), cart).map((c) => c.type)).toEqual(['rigidbody', 'collider']);
  });

  it('sees the colliders inside a prefab placed under it', () => {
    const crate = withCollider();
    const CRATE = fixedId('asset', 'crate');
    seedDocuments(services.assets, prefabKind, new Map([[CRATE, { ...prefabWith('Crate', [crate], crate.entity.id), id: CRATE }]]));
    const cart = cartOver(createEntity('Crate', [createPrefabInstance(CRATE)]));

    addComponentWithDependencies(documents, registries, cart, 'rigidbody');

    expect(componentsOf(registries, scene(), cart).map((c) => c.type)).toEqual(['rigidbody']);
  });
});

/*
 * A Joint holds the body its entity moves with, so on an entity that moves with
 * none it brings a Rigid Body, as Unity's joints require one, and that body its
 * Collider.
 */
describe('the companions a joint brings', () => {
  it('brings a Rigid Body to a Cube, and that body its Collider', () => {
    const cube = addEntity(documents, createMeshEntity('box'));

    addComponentWithDependencies(documents, registries, cube, 'joint');

    expect(componentsOf(registries, scene(), cube).map((c) => c.type)).toEqual(['mesh', 'rigidbody', 'collider', 'joint']);
    expect(findComponent(scene(), cube, 'rigidbody')?.bodyType).toBe('dynamic');
  });

  it('brings none to a child of a body', () => {
    const door = createMeshEntity('box');
    door.components.push(rigidbodyType.create(), colliderType.create());
    const hinge = addEntity(documents, createEntity('Hinge'), addEntity(documents, door));

    addComponentWithDependencies(documents, registries, hinge, 'joint');

    expect(componentsOf(registries, scene(), hinge).map((c) => c.type)).toEqual(['joint']);
  });

  it('brings none to an entity that has a Rigid Body', () => {
    const cart = addEntity(documents, createEntity('Cart', [rigidbodyType.create()]));

    addComponentWithDependencies(documents, registries, cart, 'joint');

    expect(componentsOf(registries, scene(), cart).map((c) => c.type)).toEqual(['rigidbody', 'joint']);
  });
});

/*
 * A component names another entity by id — a joint its Connected Body, a
 * script its target — so a copy made with that entity names the copy, as
 * prefab expansion already does.
 */
describe('references to the entities copied with them', () => {
  /** A Frame, and a Door jointed to it. */
  function doorway(): { frame: EntityId; door: EntityId } {
    const frame = addEntity(documents, createEntity('Frame', [colliderType.create()]));
    const door = addEntity(documents, 
      createEntity('Door', [rigidbodyType.create(), { ...jointType.create(), connectedEntity: frame }]),
    );
    return { frame, door };
  }

  it('duplicating a joint with its Connected Body names the copy; duplicating it alone keeps the original', () => {
    const { frame, door } = doorway();

    duplicateSelection(documents, registries, sel([door, frame]));

    const copiedFrame = copyOf('Frame (1)');
    expect(copiedFrame).toBeDefined();
    expect(findComponent(scene(), copyOf('Door (1)'), 'joint')?.connectedEntity).toBe(copiedFrame);
    // The originals keep theirs.
    expect(findComponent(scene(), door, 'joint')?.connectedEntity).toBe(frame);

    documents.undo();
    expect([...scene().entities.keys()].sort()).toEqual([door, frame].sort());

    duplicateSelection(documents, registries, sel([door]));
    expect(findComponent(scene(), copyOf('Door (1)'), 'joint')?.connectedEntity).toBe(frame);
  });

  it("a script's entity property follows the copy too", () => {
    const turret = addEntity(documents, createEntity('Turret'));
    const AIM = fixedId('asset', 'aim');
    const brain = addEntity(documents, 
      createEntity('Brain', [{ ...scriptType.create(), assetId: AIM, props: { target: turret } }]),
      turret,
    );

    duplicateSelection(documents, registries, sel([turret]));

    const copy = copyOf('Turret (1)');
    const copiedTurret = assertDefined(scene().entities.get(copy), 'the copied turret');
    const copiedBrain = assertDefined(copiedTurret.children[0], 'the copied brain');
    expect(copiedBrain).not.toBe(brain);
    expect(findComponent(scene(), copiedBrain, 'script')?.props['target']).toBe(copy);
  });

  it('what names the inside of an instance follows the copy of that instance', () => {
    const TANK = fixedId('asset', 'tank');
    const turret = createEntity('Turret');
    const script = { ...scriptType.create(), assetId: fixedId('asset', 'aim'), props: { target: turret.entity.id, speed: 3 } };
    const brain = createEntity('Brain', [script]);
    nest(turret, brain);
    seedDocuments(services.assets, prefabKind, new Map([[TANK, { ...prefabWith('Tank', [turret, brain], turret.entity.id), id: TANK }]]));
    const turretOf = (instance: EntityId): EntityId => instancedId(instance, turret.entity.id);
    const brainOf = (instance: EntityId) =>
      findComponent(documents.expanded().scene, instancedId(instance, brain.entity.id), 'script')?.props;
    const jointed = (id: EntityId) => findComponent(scene(), id, 'joint')?.connectedEntity;
    const tank = addEntity(documents, createEntity('Tank', [createPrefabInstance(TANK)]));
    const gunner = addEntity(documents, createEntity('Gunner', [{ ...jointType.create(), connectedEntity: turretOf(tank) }]));
    // This one takes cover too: an override, naming the inside of the instance that holds it.
    setComponentNestedField(
      documents, registries, services.notifications, instancedId(tank, brain.entity.id), script.id, ['props', 'cover'], turretOf(tank),
    );

    duplicateSelection(documents, registries, sel([tank, gunner]));

    const copy = copyOf('Tank (1)');
    expect(brainOf(copy)).toEqual({ target: turretOf(copy), cover: turretOf(copy), speed: 3 });
    expect(jointed(copyOf('Gunner (1)'))).toBe(turretOf(copy));
    // The originals keep theirs.
    expect(brainOf(tank)).toEqual({ target: turretOf(tank), cover: turretOf(tank), speed: 3 });
    expect(jointed(gunner)).toBe(turretOf(tank));

    // Alone, it holds on to the tank it was on.
    documents.undo();
    duplicateSelection(documents, registries, sel([gunner]));
    expect(jointed(copyOf('Gunner (1)'))).toBe(turretOf(tank));
  });

  it('a child selected with its parent is copied once, with it, and what names it names that copy', () => {
    const { frame, door } = doorway();
    const handle = addEntity(documents, createEntity('Handle', [{ ...jointType.create(), connectedEntity: door }]), door);
    const before = scene();

    // Whichever was picked first.
    for (const picked of [[door, handle, frame], [frame, handle, door]]) {
      duplicateSelection(documents, registries, sel(picked));

      const copy = copyOf('Door (1)');
      const [copiedHandle] = assertDefined(scene().entities.get(copy), 'the copied door').children;
      expect(scene().entities.size).toBe(2 * before.entities.size);
      expect(scene().entities.get(door)?.children).toEqual([handle]);
      expect(findComponent(scene(), assertDefined(copiedHandle, 'its handle'), 'joint')?.connectedEntity).toBe(copy);
      documents.undo();
      expect(scene()).toEqual(before);
    }
  });

  it("a water surface's light follows the copy too", () => {
    const lamp = addEntity(documents, createEntity('Lamp', [createLight('directional')]));
    const pond = addEntity(documents, createEntity('Pond', [{ ...waterType.create(), sun: { kind: 'light', entity: lamp } }]), lamp);

    duplicateSelection(documents, registries, sel([lamp]));

    const copy = copyOf('Lamp (1)');
    const copiedPond = assertDefined(scene().entities.get(copy)?.children[0], 'the copied pond');
    expect(copiedPond).not.toBe(pond);
    expect(findComponent(scene(), copiedPond, 'water')?.sun).toEqual({ kind: 'light', entity: copy });
    expect(findComponent(scene(), pond, 'water')?.sun).toEqual({ kind: 'light', entity: lamp });
  });

  it('unpacking a prefab keeps its joint on the entity it named', () => {
    const frame = createEntity('Frame', [colliderType.create()]);
    const door = createEntity('Door', [
      rigidbodyType.create(),
      { ...jointType.create(), connectedEntity: frame.entity.id },
    ]);
    frame.entity.children = [door.entity.id];
    door.entity.parent = frame.entity.id;
    const DOORWAY = fixedId('asset', 'doorway');
    seedDocuments(services.assets, prefabKind, new Map([[DOORWAY, { ...prefabWith('Doorway', [frame, door], frame.entity.id), id: DOORWAY }]]));
    const host = addEntity(documents, createEntity('Doorway', [createPrefabInstance(DOORWAY)]));

    unpackPrefabInstance(registries, { ...services, notifications: quiet() }, host);

    const unpackedFrame = copyOf('Frame');
    expect(unpackedFrame).toBeDefined();
    expect(unpackedFrame).not.toBe(instancedId(host, frame.entity.id));
    expect(findComponent(scene(), copyOf('Door'), 'joint')?.connectedEntity).toBe(unpackedFrame);
  });
});

/** Create Prefab under the entity's name, its file the library's alone, and read back from its text. */
async function makePrefab(id: EntityId, notifications = quiet()): Promise<void> {
  vi.spyOn(services.dialogs, 'askForText').mockResolvedValue(assertDefined(scene().entities.get(id), 'the entity').name);
  vi.spyOn(services.assets, 'createDocument').mockImplementation(async (kind, name, document, assetId) => {
    const read = unwrap(readDocument(registries, kind, writeDocument(registries, kind, document), assetId), name);
    seedDocuments(services.assets, kind, new Map(services.assets.library(kind).documents).set(assetId, read));
    return assetId;
  });
  await createPrefabFromEntity(registries, { ...services, notifications }, id);
}

/*
 * An entity a prefab is made of is called something else from then on, and one
 * unpacked too: `crate` is drawn as `crate/crate`, and the instance left under
 * the id it had carries none of its components.
 */
describe('what the scene names in a prefab', () => {
  it('is what it was once the prefab is made, or unpacked, one inside the other', async () => {
    const [GUARD, AIM] = [fixedId('asset', 'guard'), fixedId('asset', 'aim')];
    const brain = { ...scriptType.create(), assetId: AIM };
    const guard = createEntity('Guard', [brain]);
    seedDocuments(services.assets, prefabKind, new Map([[GUARD, { ...prefabWith('Guard', [guard], guard.entity.id), id: GUARD }]]));
    const crate = addEntity(documents, createEntity('Crate', [rigidbodyType.create()]));
    const lamp = addEntity(documents, createEntity('Lamp', [createLight('point')]), crate);
    const rope = addEntity(documents, createEntity('Rope', [rigidbodyType.create(), { ...jointType.create(), connectedEntity: crate }]));
    const pond = addEntity(documents, createEntity('Pond', [{ ...waterType.create(), sun: { kind: 'light', entity: lamp } }]));
    const aiming = { [guard.entity.id]: { components: { [brain.id]: { props: { target: lamp } } } } };
    const post = addEntity(documents, createEntity('Post', [{ ...createPrefabInstance(GUARD), overrides: aiming }]));
    const bystander = addEntity(documents, createEntity('Bystander', [{ ...jointType.create(), connectedEntity: rope }]));
    const before = scene();

    /** What each names, as it is drawn: its name, and what it carries. */
    const named = (): unknown => {
      const { scene: drawn } = documents.expanded();
      const sun = findComponent(drawn, pond, 'water')?.sun;
      const ids = {
        rope: findComponent(drawn, rope, 'joint')?.connectedEntity,
        pond: sun?.kind === 'light' ? sun.entity : undefined,
        guard: findComponent(drawn, instancedId(post, guard.entity.id), 'script')?.props['target'],
      };
      return Object.entries(ids).map(([by, id]) => {
        const entity = [...drawn.entities.values()].find((candidate) => candidate.id === id);
        return [by, entity?.name, entity && componentsOf(registries, drawn, entity.id).map(({ type }) => type)];
      });
    };
    const asMade = [['rope', 'Crate', ['rigidbody']], ['pond', 'Lamp', ['light']], ['guard', 'Lamp', ['light']]];
    expect(named()).toEqual(asMade);

    const unpack = (id: EntityId): void => unpackPrefabInstance(registries, { ...services, notifications: quiet() }, id);
    const placementOf = (name: string): EntityId =>
      assertDefined([...scene().entities.values()].find((it) => it.name === name && prefabInstanceOf(scene(), it.id))?.id, name);
    for (const gesture of [() => makePrefab(lamp), () => makePrefab(crate), () => unpack(crate), () => unpack(placementOf('Lamp'))]) {
      await gesture();
      expect(named()).toEqual(asMade);
    }

    // What names none of them is left the very component it was: nothing drawn from it is made again.
    expect(findComponent(scene(), bystander, 'joint')).toBe(findComponent(before, bystander, 'joint'));
    for (let step = 0; step < 4; step += 1) documents.undo();
    expect(scene()).toEqual(before);
  });

  /*
   * A file made before Create Prefab took them out holds ids of the scene it was
   * made in, and only what is drawn shows that its instances name them.
   */
  describe('from a prefab made before, whose own file names it', () => {
    const [GUARD, SQUAD] = [fixedId('asset', 'guard'), fixedId('asset', 'squad')];
    const player = createEntity('Player', [rigidbodyType.create()]);
    const rope = { ...jointType.create(), connectedEntity: player.entity.id };
    const brain = { ...scriptType.create(), assetId: fixedId('asset', 'aim'), props: { target: player.entity.id, speed: 3 } };
    const guard = createEntity('Guard', [rope, brain]);
    /** An instance's overrides, for its guard at `at`. */
    const saying = (at: EntityId, joint: Record<string, unknown>, script: Record<string, unknown>): Record<EntityId, PrefabOverride> => ({
      [at]: { components: { [rope.id]: joint, [brain.id]: script } },
    });
    const post = createEntity('Post', [
      { ...createPrefabInstance(GUARD), overrides: { [guard.entity.id]: { components: { [brain.id]: { 'props.cover': player.entity.id } } } } },
    ]);
    const squad = nest(createEntity('Squad'), post);

    const place = (instance: PrefabInstanceComponent, parent: EntityId | null = null): EntityId =>
      addEntity(documents, createEntity('Placed', [instance]), parent);
    const overridesOf = (instance: EntityId): unknown => prefabInstanceOf(scene(), instance)?.overrides;
    /** What the guard drawn at `id` names. */
    const aims = (id: EntityId): unknown => {
      const { scene: drawn } = documents.expanded();
      return { rope: findComponent(drawn, id, 'joint')?.connectedEntity, ...findComponent(drawn, id, 'script')?.props };
    };

    beforeEach(() => {
      seedDocuments(
        services.assets,
        prefabKind,
        new Map([
          [GUARD, { ...prefabWith('Guard', [guard], guard.entity.id), id: GUARD }],
          [SQUAD, { ...prefabWith('Squad', [squad, post], squad.entity.id), id: SQUAD }],
        ]),
      );
      addEntity(documents, structuredClone(player));
    });

    it('is what it was for each of its instances, which says so itself, field by field', async () => {
      const rock = addEntity(documents, createEntity('Rock', [rigidbodyType.create()]));
      const alone = place(createPrefabInstance(GUARD));
      const told = place({ ...createPrefabInstance(GUARD), overrides: saying(guard.entity.id, {}, { 'props.cover': player.entity.id }) });
      const others = place(createPrefabInstance(SQUAD));
      const elsewhere = place({
        ...createPrefabInstance(GUARD),
        overrides: saying(guard.entity.id, { connectedEntity: rock }, { 'props.target': rock }),
      });
      const before = scene();
      const [inSquad, id] = [instancedId(post.entity.id, guard.entity.id), player.entity.id];

      const followed = (to: EntityId): void => {
        expect(aims(instancedId(alone, guard.entity.id))).toEqual({ rope: to, target: to, speed: 3 });
        expect(overridesOf(alone)).toEqual(saying(guard.entity.id, { connectedEntity: to }, { 'props.target': to }));
        const all = saying(guard.entity.id, { connectedEntity: to }, { 'props.target': to, 'props.cover': to });
        expect(aims(instancedId(told, guard.entity.id))).toEqual({ rope: to, target: to, cover: to, speed: 3 });
        expect(overridesOf(told)).toEqual(all);
        expect(aims(instancedId(others, inSquad))).toEqual({ rope: to, target: to, cover: to, speed: 3 });
        expect(overridesOf(others)).toEqual({ [inSquad]: all[guard.entity.id] });
      };
      await makePrefab(id);
      followed(instancedId(id, id));
      unpackPrefabInstance(registries, { ...services, notifications: quiet() }, id);
      followed(assertDefined(scene().entities.get(id)?.children[0], 'the player unpacked'));

      // It names the player no more, whatever its file says: nothing drawn from it is made again.
      expect(prefabInstanceOf(scene(), elsewhere)).toBe(prefabInstanceOf(before, elsewhere));
      documents.undo();
      documents.undo();
      expect(scene()).toEqual(before);
    });

    it('goes into one prefab with its instance, and each made of that one then names its own', async () => {
      const yard = addEntity(documents, createEntity('Yard'));
      reparentEntity(documents, quiet(), player.entity.id, yard);
      const inYard = instancedId(place(createPrefabInstance(GUARD), yard), guard.entity.id);

      await makePrefab(yard);
      instantiatePrefab(services, assertDefined(prefabInstanceOf(scene(), yard)?.assetId, 'the prefab of the yard'));

      for (const instance of [yard, assertDefined(selection().at(-1), 'the second yard')]) {
        const own = instancedId(instance, player.entity.id);
        expect(aims(instancedId(instance, inYard))).toEqual({ rope: own, target: own, speed: 3 });
        expect(overridesOf(instance)).toEqual({});
      }
    });
  });
});

/*
 * An id is one scene's. In a prefab's file, it had every enemy placed since aim
 * the player of the scene the first was made in: an entity left empty once that
 * player was a prefab too, and none at all in another scene.
 */
describe('what a prefab is made of names in its scene', () => {
  const AIM = fixedId('asset', 'aim');
  const GUARD = fixedId('asset', 'guard');
  const added = (name: string, components: EntityTemplate['components'] = [], parent: EntityId | null = null): EntityId =>
    addEntity(documents, createEntity(name, components), parent);
  const fileOf = (instance: EntityId): PrefabDoc => {
    const placed = assertDefined(prefabInstanceOf(scene(), instance)?.assetId, 'the prefab placed');
    return assertDefined(services.assets.library(prefabKind).documents.get(placed), 'its file');
  };

  it('stays on the instance left there: its file names none of it, a new instance starts without it, and a copy keeps it', async () => {
    const player = added('Player');
    const crate = added('Crate', [rigidbodyType.create()]);
    const lamp = added('Lamp', [createLight('directional')]);
    const enemy = added('Enemy');
    const muzzle = added('Muzzle', [], enemy);
    const script = { ...scriptType.create(), assetId: AIM, props: { target: player, from: muzzle, speed: 3, cry: 'Halt!' } };
    const rope = { ...jointType.create(), connectedEntity: crate };
    const pond = { ...waterType.create(), sun: { kind: 'light' as const, entity: lamp } };
    const brain = added('Brain', [script], enemy);
    const tether = added('Rope', [rope], enemy);
    const pool = added('Pond', [pond], enemy);
    const before = scene();
    /** What each names, as it is drawn, and whether its script still finds the muzzle beside it. */
    const naming = (instance: EntityId | null): unknown => {
      const { scene: drawn } = documents.expanded();
      const at = (id: EntityId): EntityId => (instance === null ? id : instancedId(instance, id));
      const props = findComponent(drawn, at(brain), 'script')?.props;
      return {
        script: { ...props, from: props?.['from'] === at(muzzle) },
        rope: findComponent(drawn, at(tether), 'joint')?.connectedEntity,
        pond: findComponent(drawn, at(pool), 'water')?.sun,
      };
    };
    const asMade = naming(null);
    expect(asMade).toEqual({ script: { target: player, from: true, speed: 3, cry: 'Halt!' }, rope: crate, pond: { kind: 'light', entity: lamp } });

    const notifications = quiet();
    await makePrefab(enemy, notifications);

    expect(naming(enemy)).toEqual(asMade);
    const text = writeDocument(registries, prefabKind, fileOf(enemy));
    expect([player, crate, lamp].filter((id) => text.includes(id))).toEqual([]);
    expect(prefabInstanceOf(scene(), enemy)?.overrides).toEqual({
      [brain]: { components: { [script.id]: { 'props.target': player } } },
      [tether]: { components: { [rope.id]: { connectedEntity: crate } } },
      [pool]: { components: { [pond.id]: { sun: { kind: 'light', entity: lamp } } } },
    });
    expect(notifications.store.getState().toasts.map(({ description }) => description)).toEqual([
      'What it names of this scene stays on this instance: a new one starts without it.',
    ]);

    // Another one, wherever it is placed; and a copy of the first, which is all it was.
    instantiatePrefab(services, fileOf(enemy).id);
    expect(naming(assertDefined(selection().at(-1), 'the second enemy'))).toEqual({
      script: { from: true, speed: 3, cry: 'Halt!' },
      rope: null,
      pond: { kind: 'light', entity: null },
    });
    duplicateSelection(documents, registries, sel([enemy]));
    expect(naming(copyOf('Enemy (1)'))).toEqual(asMade);

    const after = scene();
    for (let step = 0; step < 3; step += 1) documents.undo();
    expect(scene()).toEqual(before);
    for (let step = 0; step < 3; step += 1) documents.redo();
    expect(scene()).toEqual(after);
  });

  it('stays there for the prefabs it is made of too, what else it says of them going with its file', async () => {
    const brain = { ...scriptType.create(), assetId: AIM, props: { speed: 3 } };
    const guard = createEntity('Guard', [brain]);
    seedDocuments(services.assets, prefabKind, new Map([[GUARD, { ...prefabWith('Guard', [guard], guard.entity.id), id: GUARD }]]));
    const player = added('Player');
    const squad = added('Squad');
    const posts = ['Left', 'Right'].map((name) => added(name, [createPrefabInstance(GUARD)], squad));
    const guardOf = (post: EntityId): EntityId => instancedId(post, guard.entity.id);
    const set = (post: EntityId, name: string, value: unknown): void =>
      setComponentNestedField(documents, registries, quiet(), guardOf(post), brain.id, ['props', name], value);
    for (const post of posts) {
      set(post, 'target', player);
      set(post, 'speed', 9);
      renameEntity(documents, registries, guardOf(post), 'Sentry');
    }

    await makePrefab(squad);

    const file = fileOf(squad);
    expect(writeDocument(registries, prefabKind, file)).not.toContain(player);
    for (const post of posts) {
      expect(prefabInstanceOf(file, post)?.overrides).toEqual({
        [guard.entity.id]: { name: 'Sentry', components: { [brain.id]: { 'props.speed': 9 } } },
      });
      const drawn = instancedId(squad, guardOf(post));
      expect(findComponent(documents.expanded().scene, drawn, 'script')?.props).toEqual({ target: player, speed: 9 });
    }
    expect(prefabInstanceOf(scene(), squad)?.overrides).toEqual(
      Object.fromEntries(posts.map((post) => [guardOf(post), { components: { [brain.id]: { 'props.target': player } } }])),
    );
  });

  it('is said only where there is some', async () => {
    const notifications = quiet();
    await makePrefab(added('Crate', [rigidbodyType.create()]), notifications);

    expect(notifications.store.getState().toasts.map(({ description }) => description)).toEqual(['Crate']);
    expect(prefabInstanceOf(scene(), copyOf('Crate'))?.overrides).toEqual({});
  });
});

/*
 * Unpacking ends the instance and nothing else: what it showed is what the
 * scene holds from then on. What no expansion shows — a component whose module
 * is not here, what the scene says of a prefab further in — is lost for good
 * the day it is left out, since the instance that led to it is gone.
 */
describe('unpacking a prefab', () => {
  const LAMP = fixedId('asset', 'lamp');
  const FLICKER = fixedId('componentType', 'plugin.flicker');
  const F1 = fixedId('component', 'f1');
  /** As its module's file holds it. Nothing here knows any of its fields. */
  const flicker = { id: 'f1', type: 'plugin.flicker', rate: 3, curve: { keys: [0, 1] } };

  const unpack = (id: EntityId, notifications = quiet()): void => unpackPrefabInstance(registries, { ...services, notifications }, id);
  const place = (instance: PrefabInstanceComponent): EntityId => addEntity(documents, createEntity('Placed', [instance]));

  /** A project whose one prefab, a lamp, holds a component this editor lacks the module of. */
  function flickeringLamp(): EntityId {
    const lamp = createEntity('Lamp');
    const prefab: PrefabDoc = { ...prefabWith('Lamp', [lamp], lamp.entity.id), id: LAMP };
    prefab.unknownComponents.set(FLICKER, { version: 3, components: new Map([[lamp.entity.id, new Map([[F1, flicker]])]]) });
    seedDocuments(services.assets, prefabKind, new Map([[LAMP, prefab]]));
    return lamp.entity.id;
  }

  it('keeps a component whose module is not here as found, at the version its file recorded', () => {
    flickeringLamp();
    const hosts = [place(createPrefabInstance(LAMP)), place(createPrefabInstance(LAMP))];

    for (const host of hosts) unpack(host);

    const lamps = hosts.map((host) => assertDefined(scene().entities.get(host)?.children[0], 'the lamp unpacked'));
    expect(scene().unknownComponents).toEqual(
      new Map([[FLICKER, { version: 3, components: new Map(lamps.map((lamp) => [lamp, new Map([[F1, flicker]])])) }]]),
    );

    documents.undo();
    documents.undo();
    expect(scene().unknownComponents.size).toBe(0);
  });

  it('leaves the instance as it is, and says why, where only the module could bring such a component along', () => {
    const lamp = flickeringLamp();
    const changed = place({ ...createPrefabInstance(LAMP), overrides: { [lamp]: { components: { [F1]: { rate: 9 } } } } });
    const said = (host: EntityId): string | undefined => {
      const before = scene();
      const notifications = quiet();
      unpack(host, notifications);
      expect(scene()).toBe(before);
      const [toast] = notifications.store.getState().toasts;
      return toast?.kind === 'warning' ? toast.description : undefined;
    };

    // Folding what the instance changes into the component takes its type.
    expect(said(changed)).toContain('plugin.flicker');

    // And a scene's file records one version per type: the lamp's would be written at the scene's.
    const plain = place(createPrefabInstance(LAMP));
    documents.mutate('A flicker of another version', (draft) => {
      draft.unknownComponents.set(FLICKER, { version: 2, components: new Map([[changed, new Map([[F1, flicker]])]]) });
    });
    expect(said(plain)).toContain('plugin.flicker');

    // Gone with its entity, it leaves the scene free to take the lamp's, at the lamp's version.
    deleteSelection(documents, quiet(), sel([changed]));
    unpack(plain);
    expect(scene().unknownComponents.get(FLICKER)?.version).toBe(3);
  });

  it('keeps what the scene says of a prefab further in, over what its own placement says', () => {
    const [ROOM, STREET] = [fixedId('asset', 'room'), fixedId('asset', 'street')];
    const beacon = samples.beaconType.create();
    const lamp = createEntity('Lamp', [beacon]);
    /** An entity, holding under it one that places a prefab. */
    const placing = (name: string, instance: PrefabInstanceComponent): { doc: PrefabDoc; placement: EntityId } => {
      const [root, placement] = [createEntity(name), createEntity(`Placement in the ${name}`, [instance])];
      root.entity.children = [placement.entity.id];
      placement.entity.parent = root.entity.id;
      return { doc: prefabWith(name, [root, placement], root.entity.id), placement: placement.entity.id };
    };
    const room = placing('Room', {
      ...createPrefabInstance(LAMP),
      overrides: { [lamp.entity.id]: { name: 'Lamp of the room', transform: { position: [1, 0, 0] }, components: { [beacon.id]: { strength: 0.5 } } } },
    });
    const street = placing('Street', createPrefabInstance(ROOM));
    seedDocuments(
      services.assets,
      prefabKind,
      new Map([
        [LAMP, { ...prefabWith('Lamp', [lamp], lamp.entity.id), id: LAMP }],
        [ROOM, { ...room.doc, id: ROOM }],
        [STREET, { ...street.doc, id: STREET }],
      ]),
    );
    const inTheScene = instancedId(street.placement, instancedId(room.placement, lamp.entity.id));
    const host = place({
      ...createPrefabInstance(STREET),
      overrides: { [inTheScene]: { visible: false, transform: { scale: [2, 2, 2] }, components: { [beacon.id]: { heading: 90 } } } },
    });
    /** The lamp as it is drawn, wherever it hangs. */
    const drawn = (): unknown => {
      const { scene: expanded } = documents.expanded();
      const [found, ...others] = [...expanded.entities.values()].filter((entity) => entity.name === 'Lamp of the room');
      expect(others).toEqual([]);
      const { id, visible, transform } = assertDefined(found, 'the lamp of the room');
      return { visible, transform, components: componentsOf(registries, expanded, id) };
    };
    const before = drawn();
    expect(before).toEqual({
      visible: false,
      transform: { position: [1, 0, 0], rotation: [0, 0, 0], scale: [2, 2, 2] },
      components: [{ ...beacon, strength: 0.5, heading: 90 }],
    });

    unpack(host);
    expect(drawn()).toEqual(before);
    // The room is the scene's own instance now, and unpacks as one.
    unpack(copyOf('Placement in the Street'));
    expect(drawn()).toEqual(before);
  });
});

/*
 * A load prunes nothing: it hands over a whole document and leaves the
 * selection as it was. Revert puts the selection through the rule an edit uses,
 * since one selected id naming nothing leaves the Inspector blank.
 */
describe('a selection after a scene swap', () => {
  it("keeps an id whose entity is there, and one whose instance's owner is", () => {
    const wall = addEntity(documents, createEntity('Wall'));
    const crate = addEntity(documents, createEntity('Crate'));
    const inside = instancedId(crate, LID);

    expect(pruneSelection(scene(), [wall, inside])).toEqual([wall, inside]);
  });

  it('drops an id that names nothing', () => {
    const wall = addEntity(documents, createEntity('Wall'));

    expect(pruneSelection(scene(), [wall, GONE, instancedId(GONE, LID)])).toEqual([wall]);
  });

  it('hands back the same array when nothing went, so no subscriber sees a change', () => {
    const wall = addEntity(documents, createEntity('Wall'));
    const selected = [wall];

    expect(pruneSelection(scene(), selected)).toBe(selected);
  });
});

describe('fitting a collider to its mesh', () => {
  /** A binder holding the meshes as the edit view draws them, synced to the document. */
  function drawnBinder(): SceneBinder {
    const binder = new SceneBinder({
      time: new StudioTime(),
      cameras: new CameraClaims(),
      sun: new SunService(),
      registries: builtInRegistries(),
      assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
      settings: noOverrides(),
    });
    binder.sync(documents.expanded().scene);
    return binder;
  }

  /** A Sphere of radius 1 whose Sphere collider is still 0.5, a sensor gripping at 0.2. */
  function grownSphere(): { template: EntityTemplate; colliderId: ComponentId } {
    const template = createMeshEntity('sphere');
    const [mesh] = template.components;
    if (mesh?.type !== 'mesh' || mesh.geometry.kind !== 'sphere') throw new Error('no sphere');
    mesh.geometry = { ...mesh.geometry, radius: 1 };
    const collider: ColliderComponent = {
      ...colliderType.create(),
      shape: createColliderShape('sphere'),
      isSensor: true,
    };
    collider.material.friction = 0.2;
    template.components.push(collider);
    return { template, colliderId: collider.id };
  }

  const colliderOf = (entityId: EntityId, componentId: ComponentId): ColliderComponent => {
    const found = componentsOf(registries, scene(), entityId).find((c) => c.id === componentId);
    if (found?.type !== 'collider') throw new Error('no collider');
    return found;
  };

  it('fits a Sphere collider to its mesh and keeps everything else, in one undo step', () => {
    const { template, colliderId } = grownSphere();
    const entityId = addEntity(documents, template);

    fitColliderToMesh(registries, { documents, notifications: quiet() }, entityId, colliderId, drawnBinder());

    const fitted = colliderOf(entityId, colliderId);
    if (fitted.shape.kind !== 'sphere') throw new Error('not a sphere');
    expect(Math.abs(fitted.shape.radius - 1)).toBeLessThan(1e-6);
    fitted.shape.center.forEach((value) => expect(Math.abs(value)).toBeLessThan(1e-6));
    expect(fitted.isSensor).toBe(true);
    expect(fitted.material.friction).toBe(0.2);

    documents.undo();
    const before = colliderOf(entityId, colliderId);
    expect(before.shape.kind === 'sphere' && before.shape.radius).toBe(0.5);
  });

  it('fits its own entity’s meshes, never its children’s', () => {
    const { template, colliderId } = grownSphere();
    const above = createMeshEntity('box');
    above.entity.transform.position = [0, 3, 0];
    const entityId = addEntity(documents, template);
    addEntity(documents, above, entityId);

    fitColliderToMesh(registries, { documents, notifications: quiet() }, entityId, colliderId, drawnBinder());

    const fitted = colliderOf(entityId, colliderId);
    expect(fitted.shape.kind === 'sphere' && Math.abs(fitted.shape.radius - 1)).toBeLessThan(1e-6);
  });

  it('says so, and writes nothing, when the entity draws no mesh of its own', () => {
    const collider = colliderType.create();
    const entityId = addEntity(documents, createEntity('Shelf', [collider]));
    const { revision } = record();

    const notifications = createNotificationsService();
    fitColliderToMesh(registries, { documents, notifications }, entityId, collider.id, drawnBinder());

    expect(record().revision).toBe(revision);
    const warnings = notifications.store.getState().toasts.filter((toast) => toast.kind === 'warning');
    expect(warnings).toHaveLength(1);
    expect(`${warnings[0]?.title} ${warnings[0]?.description}`).toContain('"Shelf"');
  });
});

/*
 * The round-trip property, the measure that pays for itself
 * most: on any sequence of commands, N undos return the editor to where it
 * started and N redos to where it ended.
 *
 * It is worth more than the same number of per-command tests because it does not
 * name the commands. "The inverse of X is wrong" is caught for every X, today
 * and for the ones nobody has written yet — which is the only kind of test that
 * resists a codebase still growing features.
 *
 * State here means the document *and* the selection. Undo that restores the
 * scene but not the selection is exactly the defect, and a property test that ignored
 * the selection would have passed straight through it.
 */

/** Deterministic, so a failure can be replayed rather than guessed at. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Everything a user could notice, as one comparable value. */
function snapshot(): string {
  return JSON.stringify({
    scene: serializeScene(registries, scene()),
    selection: [...selection()],
  });
}

const KINDS = ['box', 'sphere', 'cylinder'] as const;

/**
 * One random command against whatever is currently in the scene.
 *
 * Every one may legitimately do nothing — deleting from an empty scene, grouping
 * an empty selection — which is itself worth exercising: a command that records
 * an entry for a no-op breaks the count on which the round trip rests.
 */
function step(pick: () => number): void {
  const ids = [...scene().entities.keys()];
  const any = () => ids[Math.floor(pick() * ids.length)];
  const choice = Math.floor(pick() * 8);

  switch (choice) {
    case 0:
      addEntity(documents, createMeshEntity(KINDS[Math.floor(pick() * KINDS.length)] ?? 'box'));
      return;
    case 1:
      addEntity(documents, createEntity('Empty'), ids.length > 0 ? (any() ?? null) : null);
      return;
    case 2: {
      const id = any();
      if (id !== undefined) deleteSelection(documents, createNotificationsService(), sel([id]));
      return;
    }
    case 3: {
      const id = any();
      const parent = any();
      if (id !== undefined) reparentEntity(documents, createNotificationsService(), id, pick() < 0.3 ? null : (parent ?? null));
      return;
    }
    case 4: {
      const id = any();
      if (id !== undefined) renameEntity(documents, registries, id, `Renamed ${Math.floor(pick() * 1000)}`);
      return;
    }
    case 5: {
      const id = any();
      if (id === undefined) return;
      // Sometimes coalesced, sometimes not: an entry that absorbs later writes
      // has a different shape, and both must undo to the same place.
      const key = pick() < 0.5 ? { coalesceKey: 'drag' } : undefined;
      setTransform(documents, registries, id, { position: [pick() * 10, pick() * 10, pick() * 10] }, key);
      return;
    }
    case 6: {
      const id = any();
      if (id !== undefined) duplicateSelection(documents, registries, sel([id]));
      return;
    }
    default: {
      const id = any();
      if (id === undefined) return;
      if (pick() < 0.5) {
        documents.select([id]);
        groupSelection(documents, documents.selection());
      } else {
        setEntityVisible(documents, registries, id, pick() < 0.5);
      }
    }
  }
}

describe('undo and redo, on any sequence of commands', () => {
  for (const seed of [1, 7, 42, 1337, 90210]) {
    it(`returns to where it started and back again (seed ${seed})`, () => {
      const pick = random(seed);
      const start = snapshot();

      for (let n = 0; n < 40; n++) step(pick);
      const end = snapshot();
      // Otherwise the property is vacuous: forty no-ops undo perfectly.
      expect(end).not.toBe(start);

      const depth = record().past.length;
      expect(depth).toBeGreaterThan(5);

      for (let n = 0; n < depth; n++) documents.undo();
      expect(selectCanUndo(documents.store.getState())).toBe(false);
      expect(snapshot()).toBe(start);

      for (let n = 0; n < depth; n++) documents.redo();
      expect(selectCanRedo(documents.store.getState())).toBe(false);
      expect(snapshot()).toBe(end);
    });
  }

  it('stays consistent when undo and redo interleave', () => {
    const pick = random(2024);
    for (let n = 0; n < 30; n++) step(pick);

    // Walk back and forth over the middle of the stack, landing where we began.
    const marks: string[] = [];
    for (let n = 0; n < 8; n++) {
      marks.push(snapshot());
      documents.undo();
    }
    for (let n = 0; n < 8; n++) {
      documents.redo();
      expect(snapshot()).toBe(marks.pop());
    }
  });

  it('drops the redo stack when an edit follows an undo', () => {
    addEntity(documents, createMeshEntity('box'));
    addEntity(documents, createMeshEntity('sphere'));
    documents.undo();
    expect(selectCanRedo(documents.store.getState())).toBe(true);

    addEntity(documents, createMeshEntity('cylinder'));
    expect(selectCanRedo(documents.store.getState())).toBe(false);
  });
});

/*
 * A window's documents: the scene, and the prefabs opened over it, each with
 * its own history and selection, the deepest one active.
 *
 * Opening a prefab once cleared the scene's history rather than setting it
 * aside, so a double-click on a prefab erased an hour of undos; and coming
 * back forced the scene clean. A record per document is what makes both
 * impossible: leaving a prefab hands the scene's record back as it was left.
 */
describe('the scene and the prefabs opened over it', () => {
  const CRATE = fixedId('asset', 'prefab-crate');
  const ROOM = fixedId('asset', 'prefab-room');

  /** A prefab carries the id it is filed under, as the main process reads it. */
  function prefabNamed(name: string, id: AssetId): PrefabDoc {
    const root = createMeshEntity('box');
    root.entity.name = name;
    return { ...prefabWith(name, [root], root.entity.id), id };
  }

  function prefabEntry(id: AssetId, name: string): AssetEntry {
    const path = `assets/prefabs/${name}.prefab.json`;
    return {
      id,
      name,
      kind: 'prefab',
      path,
      folder: 'prefabs',
      sizeBytes: 1,
      modifiedAt: 1,
      importedAt: 1,
      hash: 'h',
      settings: defaultSettings(registries, 'prefab', path),
      importedPath: null,
    };
  }

  /** A window of its own, a room and a crate in its project, and a host that takes their saves. */
  function windowWithPrefabs() {
    const host = testHost({ 'assets:saveDocument': savingInto(() => own.assets) });
    const own: EditorServices = testServices({ registries, host: host.bridge });
    seed(own.assets.store, { manifest: { ...emptyManifest(), assets: [prefabEntry(CRATE, 'Crate'), prefabEntry(ROOM, 'Room')] } });
    seedDocuments(
      own.assets,
      prefabKind,
      new Map([
        [CRATE, prefabNamed('Crate', CRATE)],
        [ROOM, prefabNamed('Room', ROOM)],
      ]),
    );
    return {
      host,
      services: own,
      documents: own.documents,
      /** The prefabs written, by id, in order. */
      saves: () =>
        host.invoked
          .filter(([name]) => name === 'assets:saveDocument')
          .map(([, args]) => own.assets.store.getState().manifest.assets.find((asset) => asset.path === args[1])?.id),
      stored: (id: AssetId) => assertDefined(own.assets.library(prefabKind).documents.get(id), 'the stored prefab'),
    };
  }

  it('edits, undoes and redoes the active document alone', () => {
    const { documents } = windowWithPrefabs();
    addEntity(documents, createMeshEntity('box'));
    const scene = documents.store.getState().scene;

    documents.openPrefab(CRATE);
    addEntity(documents, createMeshEntity('sphere'));
    documents.undo();
    documents.redo();

    const state = documents.store.getState();
    expect(state.scene).toBe(scene);
    expect(state.prefabs.at(-1)?.past).toHaveLength(1);
    expect(state.prefabs.at(-1)?.content.entities.size).toBe(2);
  });

  it('opens a prefab active, with an empty history and its root selected', () => {
    const { documents, stored } = windowWithPrefabs();
    addEntity(documents, createMeshEntity('box'));

    documents.openPrefab(CRATE);

    const state = documents.store.getState();
    const crate = assertDefined(state.prefabs.at(-1), 'the open crate');
    expect(activeDocument(state)).toBe(crate);
    expect(documents.content()).toBe(crate.content);
    expect(crate.past).toEqual([]);
    expect(selectSelection(state)).toEqual([stored(CRATE).root]);
    expect(state.scene.past).toHaveLength(1);
  });

  it('saves a prefab on the way out, and gives the scene its record back as it was left', async () => {
    const { documents, saves, stored } = windowWithPrefabs();
    const kept = addEntity(documents, createMeshEntity('box'));
    renameEntity(documents, registries, kept, 'Kept');
    const scene = documents.store.getState().scene;

    documents.openPrefab(CRATE);
    addEntity(documents, createMeshEntity('sphere'));
    await documents.closePrefabs();

    expect(saves()).toEqual([CRATE]);
    expect(stored(CRATE).entities.size).toBe(2);
    expect(documents.store.getState().prefabs).toEqual([]);
    // The same record: its content, its history, its selection, its save marker.
    expect(documents.store.getState().scene).toBe(scene);
  });

  it('closes nested prefabs innermost first, writing what it composed', async () => {
    const { documents, saves, stored } = windowWithPrefabs();
    documents.openPrefab(ROOM);
    addEntity(documents, createMeshEntity('box'));
    documents.openPrefab(CRATE);
    addEntity(documents, createMeshEntity('box'));

    const composed = documents.composed();
    expect(composed.scene).toBe(documents.store.getState().scene.content);
    expect(saves()).toEqual([]);

    await documents.closePrefabs();

    expect(saves()).toEqual([CRATE, ROOM]);
    for (const id of [CRATE, ROOM]) expect(stored(id)).toEqual(composed.prefabs.get(id));
  });

  it('writes and cleans every open prefab, and leaves them open', async () => {
    const { documents, saves } = windowWithPrefabs();
    documents.openPrefab(ROOM);
    addEntity(documents, createMeshEntity('box'));
    documents.openPrefab(CRATE);
    addEntity(documents, createMeshEntity('box'));
    const before = documents.store.getState();

    await documents.savePrefabs();

    const after = documents.store.getState();
    expect(saves()).toEqual([CRATE, ROOM]);
    expect(after.prefabs.map(({ assetId }) => assetId)).toEqual([ROOM, CRATE]);
    expect(after.prefabs.map(({ content }) => content)).toEqual(before.prefabs.map(({ content }) => content));
    expect(after.prefabs.every(({ revision, savedRevision }) => revision === savedRevision)).toBe(true);
    expect(selectWindowUnsaved(after)).toBe(false);
  });

  it('moves both signals at a switch, and answers everything since', async () => {
    const { documents } = windowWithPrefabs();
    const seen = documents.changesSince(0).revision;
    const { structureRevision, componentRevision } = documents.store.getState();

    documents.openPrefab(CRATE);

    expect(documents.store.getState().structureRevision).toBeGreaterThan(structureRevision);
    expect(documents.store.getState().componentRevision).toBeGreaterThan(componentRevision);
    const opened = documents.changesSince(seen);
    expect(opened.entities).toBe('*');

    await documents.closePrefabs();
    expect(documents.changesSince(opened.revision).entities).toBe('*');
  });

  it('refuses every change from Play to Stop, and keeps every record', () => {
    const { services: own, documents } = windowWithPrefabs();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    addEntity(documents, createMeshEntity('box'));
    addEntity(documents, createMeshEntity('sphere'));
    documents.undo();
    const before = documents.store.getState();

    own.play.play();
    addEntity(documents, createMeshEntity('cylinder'));
    documents.undo();
    documents.redo();
    documents.openPrefab(CRATE);
    // Paused is still a game Stop will end.
    own.play.togglePause();
    addEntity(documents, createMeshEntity('cylinder'));

    expect(documents.store.getState().scene).toBe(before.scene);
    expect(documents.store.getState().prefabs).toBe(before.prefabs);
    const titles = own.notifications.store.getState().toasts.map(({ title }) => title);
    expect(titles).toContain('Stop the game to edit the scene');
    expect(titles).toContain('Stop the game to open a prefab');

    own.play.stop();
    documents.undo();
    expect(documents.store.getState().scene).not.toBe(before.scene);
    errors.mockRestore();
  });

  it('expands a saved prefab anew, with nothing pushed into it', async () => {
    const { services: own, documents } = windowWithPrefabs();
    const host = addEntity(documents, createEntity('Crate', [createPrefabInstance(CRATE)]));
    const before = documents.expanded();

    const barrel = prefabNamed('Barrel', CRATE);
    await own.assets.saveDocument(prefabKind, CRATE, barrel);

    const after = documents.expanded();
    expect(after).not.toBe(before);
    expect(after.scene.entities.get(instancedId(host, barrel.root))?.name).toBe('Barrel');
  });

  it('knows what is unsaved, for the window and for the scene', async () => {
    const { documents } = windowWithPrefabs();
    const unsaved = () => {
      const state = documents.store.getState();
      return { window: selectWindowUnsaved(state), scene: selectSceneUnsaved(state) };
    };
    expect(unsaved()).toEqual({ window: false, scene: false });

    addEntity(documents, createMeshEntity('box'));
    expect(unsaved()).toEqual({ window: true, scene: true });
    documents.sceneSaved(documents.store.getState().scene.revision);
    expect(unsaved()).toEqual({ window: false, scene: false });

    documents.openPrefab(CRATE);
    expect(unsaved()).toEqual({ window: false, scene: false });
    addEntity(documents, createMeshEntity('box'));
    expect(unsaved()).toEqual({ window: true, scene: false });
    await documents.closePrefabs();
    expect(unsaved()).toEqual({ window: false, scene: false });

    // The scene's edits, behind an untouched prefab: the window holds them.
    addEntity(documents, createMeshEntity('box'));
    documents.openPrefab(ROOM);
    expect(unsaved()).toEqual({ window: true, scene: true });
  });

  it('tells the main process once per change of the answer', async () => {
    const { host, documents } = windowWithPrefabs();
    const reports = () => host.sent.filter(([name]) => name === 'project:setDirty').map(([, dirty]) => dirty);

    const stop = watchUnsaved(host.bridge, documents);
    expect(reports()).toEqual([false]);

    // A drag is many edits, and the answer moves once.
    for (let step = 0; step < 10; step++) addEntity(documents, createMeshEntity('box'));
    expect(reports()).toEqual([false, true]);
    // Synchronous: a gesture that saves and then asks to switch scene needs
    // the main process told first.
    documents.sceneSaved(documents.store.getState().scene.revision);
    expect(reports()).toEqual([false, true, false]);

    // Unsaved work moving between documents is never in neither: an
    // "unsaved: false" in between is a window let close without a word.
    addEntity(documents, createMeshEntity('box'));
    documents.openPrefab(ROOM);
    documents.openPrefab(CRATE);
    await documents.closePrefabs();
    expect(reports()).toEqual([false, true, false, true]);

    stop();
    documents.sceneSaved(documents.store.getState().scene.revision);
    expect(reports()).toEqual([false, true, false, true]);
  });
});

/*
 * The one expansion everything reads, and what it is memoised on.
 *
 * The inputs are compared by identity, which is what makes immer's structural
 * sharing an exact "nothing changed"; and the previous result is handed to the
 * next computation, which is what lets an untouched prefab instance give back
 * the entities it produced last time. Without the second the binder throws
 * away every geometry in the scene on each keystroke — it decides what to
 * rebuild by comparing identity.
 */
describe('the expansion everything shares', () => {
  const TREE = fixedId('asset', 'tree');
  const treePrefab = (): PrefabDoc => {
    const trunk = createMeshEntity('cylinder');
    trunk.entity.name = 'Trunk';
    return { ...prefabWith('Tree', [trunk], trunk.entity.id), id: TREE };
  };
  const ROCK = fixedId('entity', 'rock');

  beforeEach(() => {
    seedDocuments(services.assets, prefabKind, new Map([[TREE, treePrefab()]]));
    const rock = createEntity('Rock');
    rock.entity.id = ROCK;
    documents.load(sceneWith([createEntity('Tree', [createPrefabInstance(TREE)]), rock]));
  });

  it('computes once for as many reads as you like', () => {
    expect(documents.expanded()).toBe(documents.expanded());
  });

  it('recomputes when the document moves, and when the prefab library does', () => {
    const first = documents.expanded();
    renameEntity(documents, registries, ROCK, 'Stone');
    const second = documents.expanded();
    expect(second).not.toBe(first);

    // Editing a prefab changes what a scene shows without touching a single
    // entity in it: the table's identity is what says so.
    seedDocuments(services.assets, prefabKind, new Map([[TREE, treePrefab()]]));
    expect(documents.expanded()).not.toBe(second);
  });

  it('gives back the entities an untouched instance produced last time', () => {
    const before = documents.expanded();
    const produced = assertDefined(
      [...before.scene.entities.keys()].find((id) => !scene().entities.has(id)),
      'the entity the expansion invented',
    );

    renameEntity(documents, registries, ROCK, 'Stone');

    const after = documents.expanded();
    expect(after).not.toBe(before);
    expect(after.scene.entities.get(produced)).toBe(before.scene.entities.get(produced));
  });
});
