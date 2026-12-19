import {
  assertDefined,
  cameraType,
  componentsOf,
  createAudioSourceEntity,
  colliderType,
  createColliderShape,
  createEmptyScene,
  createEntity,
  createLight,
  createMeshEntity,
  createModelEntity,
  createPrefabInstance,
  jointType,
  createRenderingSettings,
  rigidbodyType,
  scriptType,
  findComponent,
  fixedId,
  instancedId,
  putComponent,
  serializeScene,
  waterType,
  type AudioSourceComponent,
  type ColliderComponent,
  type ComponentId,
  type EntityId,
  type EntityTemplate,
} from '@three-studio/core';
import { AssetCache } from '@three-studio/runtime/assets/AssetCache';
import { NULL_ASSET_RESOLVER } from '@three-studio/runtime/assets/AssetResolver';
import { CameraClaims } from '@three-studio/runtime/world/cameras';
import { SunService } from '@three-studio/runtime/world/sun';
import { SceneBinder } from '@three-studio/runtime/SceneBinder';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prefabWith } from '../../core/test/fixtures';
import {
  addComponentWithDependencies,
  addEntity,
  duplicateSelection,
  deleteSelection,
  removeComponent,
  renameEntity,
  reparentEntity,
  setComponentNestedField,
  setTransform,
} from '../src/commands/sceneCommands';
import { unpackPrefabInstance } from '../src/commands/prefabCommands';
import { fitColliderToMesh } from '../src/components/collider/fit';
import { pruneSelection, selectDirty, useDocumentStore } from '../src/state/documentStore';
import { useEditorStore } from '../src/state/editorStore';
import { Selection } from '../src/state/selection';
import { expandedScene } from '../src/state/expansion';
import { builtInRegistries } from './registries';
import { StudioTime } from '@three-studio/runtime/time/StudioTime';
import { createNotificationsService } from '../src/services/notifications';

const registries = builtInRegistries();
/** Toasts nobody reads: the tests that read one make their own. */
const quiet = () => createNotificationsService();

/** A selection over the scene as it is drawn, for commands that take one. */
const sel = (ids: readonly EntityId[]) => Selection.of(ids, expandedScene(registries).scene);

const doc = () => useDocumentStore.getState();
const scene = () => useDocumentStore.getState().scene;
const dirty = () => selectDirty(useDocumentStore.getState());
const selection = () => useEditorStore.getState().selection;
const CLIP = fixedId('asset', 'clip');
const LID = fixedId('entity', 'lid');
const GONE = fixedId('entity', 'gone');

beforeEach(() => {
  useDocumentStore.getState().replaceScene(createEmptyScene());
  useEditorStore.getState().clearSelection();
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
    // until then every comparison against it answers `false`, so a source with
    // `spatialBlend: NaN` is neither 2D nor 3D and nothing anywhere reports a
    // fault.
    //
    // It arrived through a live control. Dragging 2D ↔ 3D to zero changes
    // `inspectorSignature`, which rebuilds the pane *mid-drag*; Tweakpane keeps
    // its `mousemove` and `mouseup` on the document until the button comes up,
    // so the disposed slider took one more reading from an element no longer in
    // the layout — width zero — and mapped the pointer with a division of zero
    // by zero.
    const template = createAudioSourceEntity(CLIP);
    const component = template.components[0] as AudioSourceComponent;
    const entityId = addEntity(template);

    setComponentNestedField(registries, quiet(), entityId, component.id, ['spatialBlend'], 0);
    expect(read(entityId, component.id).spatialBlend).toBe(0);

    setComponentNestedField(registries, quiet(), entityId, component.id, ['spatialBlend'], Number.NaN);
    setComponentNestedField(registries, quiet(), entityId, component.id, ['spatialBlend'], Number.POSITIVE_INFINITY);

    expect(read(entityId, component.id).spatialBlend).toBe(0);
  });

  it('leaves every ordinary number alone, including zero and the negatives', () => {
    // The guard must be about *finiteness* and nothing else. A refusal that also
    // caught 0 would make half the fields in the inspector unusable.
    const template = createAudioSourceEntity(CLIP);
    const component = template.components[0] as AudioSourceComponent;
    const entityId = addEntity(template);

    for (const value of [0, -1200, 0.001, 1]) {
      setComponentNestedField(registries, quiet(), entityId, component.id, ['detune'], value);
      expect(read(entityId, component.id).detune).toBe(value);
    }
  });
});

function read(entityId: EntityId, componentId: string): AudioSourceComponent {
  const found = componentsOf(registries, scene(), entityId).find((c) => c.id === componentId);
  if (found?.type !== 'audioSource') throw new Error('no audio source');
  return found;
}

describe('document store', () => {
  it('adds an entity and undoes it', () => {
    const cube = createMeshEntity('box');
    addEntity(cube);
    expect(scene().entities.get(cube.entity.id)?.name).toBe('Cube');
    expect(scene().rootOrder).toContain(cube.entity.id);

    doc().undo();
    expect(scene().entities.get(cube.entity.id)).toBeUndefined();
    expect(scene().rootOrder).not.toContain(cube.entity.id);

    doc().redo();
    expect(scene().entities.get(cube.entity.id)?.name).toBe('Cube');
  });

  it('records a label per history entry', () => {
    addEntity(createMeshEntity('sphere'));
    expect(doc().undoLabel()).toBe('Add Sphere');
    doc().undo();
    expect(doc().redoLabel()).toBe('Add Sphere');
  });

  it('deletes a subtree and restores it whole', () => {
    const parent = createEntity('Parent');
    const child = createEntity('Child');
    addEntity(parent);
    addEntity(child, parent.entity.id);

    expect(scene().entities.get(parent.entity.id)?.children).toEqual([child.entity.id]);

    deleteSelection(quiet(), sel([parent.entity.id]));
    expect(scene().entities.get(parent.entity.id)).toBeUndefined();
    // A deleted parent must take its descendants with it, not orphan them.
    expect(scene().entities.get(child.entity.id)).toBeUndefined();

    doc().undo();
    expect(scene().entities.get(child.entity.id)?.parent).toBe(parent.entity.id);
    expect(scene().entities.get(parent.entity.id)?.children).toEqual([child.entity.id]);
  });

  it('reparents and unparents', () => {
    const a = createEntity('A');
    const b = createEntity('B');
    addEntity(a);
    addEntity(b);

    reparentEntity(quiet(), b.entity.id, a.entity.id);
    expect(scene().entities.get(b.entity.id)?.parent).toBe(a.entity.id);
    expect(scene().rootOrder).toEqual([a.entity.id]);

    reparentEntity(quiet(), b.entity.id, null);
    expect(scene().entities.get(b.entity.id)?.parent).toBeNull();
    expect(scene().rootOrder).toEqual([a.entity.id, b.entity.id]);
  });

  it('refuses to reparent an entity under its own descendant', () => {
    const parent = createEntity('Parent');
    const child = createEntity('Child');
    addEntity(parent);
    addEntity(child, parent.entity.id);

    reparentEntity(quiet(), parent.entity.id, child.entity.id);

    // The move is rejected outright: allowing it would detach the subtree from
    // the scene with no way to reach it again.
    expect(scene().entities.get(parent.entity.id)?.parent).toBeNull();
    expect(scene().entities.get(child.entity.id)?.parent).toBe(parent.entity.id);
  });

  it('collapses a coalesced drag into one undo step', () => {
    const cube = createMeshEntity('box');
    addEntity(cube);
    const historyAfterAdd = doc().past.length;

    for (let step = 1; step <= 20; step++) {
      setTransform(registries, cube.entity.id, { position: [step, 0, 0] }, { coalesceKey: `drag:${cube.entity.id}` });
    }

    expect(doc().past.length).toBe(historyAfterAdd + 1);
    expect(scene().entities.get(cube.entity.id)?.transform.position).toEqual([20, 0, 0]);

    // One undo must return to where the gesture started, not to step 19.
    doc().undo();
    expect(scene().entities.get(cube.entity.id)?.transform.position).toEqual([0, 0.5, 0]);
  });

  it('starts a new history entry when the coalesce key changes', () => {
    const cube = createMeshEntity('box');
    addEntity(cube);
    const base = doc().past.length;

    setTransform(registries, cube.entity.id, { position: [1, 0, 0] }, { coalesceKey: 'drag:a' });
    setTransform(registries, cube.entity.id, { position: [2, 0, 0] }, { coalesceKey: 'drag:b' });

    expect(doc().past.length).toBe(base + 2);
  });

  it('tracks which entities the binder must re-read', () => {
    const cube = createMeshEntity('box');
    addEntity(cube);
    const seen = doc().changesSince(0).revision;

    renameEntity(registries, cube.entity.id, 'Renamed');
    expect([...(doc().changesSince(seen).entities as ReadonlySet<EntityId>)]).toEqual([cube.entity.id]);
  });

  it('duplicates a subtree under a fresh set of ids', () => {
    const parent = createEntity('Parent');
    const child = createEntity('Child');
    addEntity(parent);
    addEntity(child, parent.entity.id);

    duplicateSelection(registries, sel([parent.entity.id]));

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
      addEntity(cube),
    );

    duplicateSelection(registries, sel(cubes));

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
    addEntity(parent);
    addEntity(child, parent.entity.id);
    addEntity(lone);
    const before = scene();

    duplicateSelection(registries, sel([parent.entity.id, lone.entity.id]));
    const after = scene();
    expect(serializeScene(registries, after)).not.toBe(serializeScene(registries, before));

    doc().undo();
    expect(scene()).toEqual(before);
    expect(serializeScene(registries, scene())).toBe(serializeScene(registries, before));

    doc().redo();
    expect(scene()).toEqual(after);
    expect(serializeScene(registries, scene())).toBe(serializeScene(registries, after));
  });

  it('names the copy of a copy by the next name that is free', () => {
    const cube = addEntity(createMeshEntity('box'));
    duplicateSelection(registries, sel([cube]));
    const first = assertDefined(scene().rootOrder[1], 'the first copy');

    duplicateSelection(registries, sel([first]));

    expect(scene().rootOrder.map((id) => scene().entities.get(id)?.name)).toEqual(['Cube', 'Cube (1)', 'Cube (2)']);
  });

  it('counts the name of an entity nested under another as taken', () => {
    const cube = addEntity(createEntity('Cube'));
    addEntity(createEntity('Cube (1)'), cube);

    duplicateSelection(registries, sel([cube]));

    const copy = assertDefined(scene().rootOrder[1], 'the copy');
    expect(scene().entities.get(copy)?.name).toBe('Cube (2)');
  });

  it('clears history when a new document replaces the current one', () => {
    addEntity(createMeshEntity('box'));
    expect(doc().canUndo()).toBe(true);

    doc().replaceScene(createEmptyScene());
    expect(doc().canUndo()).toBe(false);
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
    addEntity(cube);
    expect(selection()).toEqual([cube.entity.id]);

    doc().undo();

    // The selection used to be set after `mutate`, so no entry described it
    // and undo could not take it back — the gizmo then asked the binder for an
    // object that no longer existed.
    expect(selection()).toEqual([]);

    doc().redo();
    expect(selection()).toEqual([cube.entity.id]);
  });

  it('puts back what was selected before a delete', () => {
    const keep = createMeshEntity('box');
    const gone = createMeshEntity('sphere');
    addEntity(keep);
    addEntity(gone);
    useEditorStore.getState().setSelection([keep.entity.id, gone.entity.id]);

    deleteSelection(quiet(), sel([gone.entity.id]));
    expect(selection()).toEqual([keep.entity.id]);

    doc().undo();
    expect(selection()).toEqual([keep.entity.id, gone.entity.id]);
  });

  it('selects the copies a duplicate produced, and only inside its own entry', () => {
    const cube = createMeshEntity('box');
    addEntity(cube);

    duplicateSelection(registries, sel([cube.entity.id]));
    const copies = selection();
    expect(copies).toHaveLength(1);
    expect(copies[0]).not.toBe(cube.entity.id);

    // The ids only exist once the recipe has run, which is what the function
    // form of `select` is for.
    doc().undo();
    expect(selection()).toEqual([cube.entity.id]);
  });

  it('drops a selected id the scene no longer holds', () => {
    const parent = createEntity('Parent');
    const child = createEntity('Child');
    addEntity(parent);
    addEntity(child, parent.entity.id);
    useEditorStore.getState().setSelection([child.entity.id]);

    // The child goes with its parent, and nothing named it in the command.
    deleteSelection(quiet(), sel([parent.entity.id]));
    expect(selection()).toEqual([]);
  });

  it('keeps a selection made inside a prefab instance', () => {
    const host = createEntity('Host');
    addEntity(host);
    const produced = instancedId(host.entity.id, fixedId('entity', 'root'));
    useEditorStore.getState().setSelection([produced]);

    renameEntity(registries, host.entity.id, 'Renamed');

    // An expanded id is not in `scene.entities` and pruning against the document
    // alone would clear every selection made inside a prefab.
    expect(selection()).toEqual([produced]);
  });

  it('reaches the start of a gesture in one undo, selection included', () => {
    const cube = createMeshEntity('box');
    addEntity(cube);
    useEditorStore.getState().setSelection([cube.entity.id]);

    for (let step = 1; step <= 5; step++) {
      setTransform(registries, cube.entity.id, { position: [step, 0, 0] }, { coalesceKey: `drag:${cube.entity.id}` });
    }

    doc().undo();
    expect(scene().entities.get(cube.entity.id)?.transform.position).toEqual([0, 0.5, 0]);
    expect(selection()).toEqual([cube.entity.id]);
  });
});

describe('knowing whether the work is saved', () => {
  it('keeps the unsaved marker when a restore puts the same document back', () => {
    addEntity(createMeshEntity('box'));
    expect(dirty()).toBe(true);
    const snapshot = scene();

    // What Play/Stop and leaving Prefab Mode do: hand back a document that
    // was set aside. `keepHistory` is what tells a restore from a load — a load
    // legitimately starts clean, a restore must not lie about unsaved work,
    // which is how it got lost with no warning on close.
    doc().replaceScene(snapshot, { keepHistory: true });

    expect(dirty()).toBe(true);
  });

  it('comes back clean when undo reaches the last save', () => {
    addEntity(createMeshEntity('box'));
    doc().markClean();
    expect(dirty()).toBe(false);

    addEntity(createMeshEntity('sphere'));
    expect(dirty()).toBe(true);

    // A boolean could not do this: it had no way back down, so undoing to the
    // save point left the document marked modified for ever.
    doc().undo();
    expect(dirty()).toBe(false);

    doc().redo();
    expect(dirty()).toBe(true);
  });

  it('is clean after loading a document, whatever came before', () => {
    addEntity(createMeshEntity('box'));
    doc().replaceScene(createEmptyScene());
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
    addEntity(createMeshEntity('box'));
    const seen = doc().changesSince(0).revision;
    const { past, revision, savedRevision, structureRevision, componentRevision } = doc();

    doc().adoptIdentity({ id: fixedId('scene', 'c'), name: 'Copy' });

    expect(scene().id).toBe('c');
    expect(scene().name).toBe('Copy');
    expect(doc().past).toBe(past);
    expect(doc()).toMatchObject({ revision, savedRevision, structureRevision, componentRevision });
    expect(dirty()).toBe(true);
    const changes = doc().changesSince(seen);
    expect((changes.entities as ReadonlySet<EntityId>).size).toBe(0);
    expect(changes.environment).toBe(false);
    expect(changes.revision).toBe(seen);

    doc().undo();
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
    addEntity(cube);

    for (let step = 1; step <= 100; step++) {
      setTransform(registries, cube.entity.id, { position: [step, 0, 0] }, { coalesceKey: 'drag' });
    }

    const entry = doc().past.at(-1);
    // One write per axis of `position`, not one per frame.
    expect(entry?.patches.length).toBeLessThanOrEqual(4);
    expect(entry?.inverse.length).toBeLessThanOrEqual(4);

    expect(scene().entities.get(cube.entity.id)?.transform.position).toEqual([100, 0, 0]);
    doc().undo();
    expect(scene().entities.get(cube.entity.id)?.transform.position).toEqual([0, 0.5, 0]);
    doc().redo();
    expect(scene().entities.get(cube.entity.id)?.transform.position).toEqual([100, 0, 0]);
  });

  it('leaves a patch set that is not all replaces alone', () => {
    addEntity(createEntity('A'));

    // Two inserts at the same index, coalesced. Both patches are `add` on
    // `rootOrder/0` — the same path — and merging by path would keep one and
    // lose an entity. An `add` or `remove` on an array moves the indices around
    // it, so it does not merge the way a `replace` does.
    for (let step = 0; step < 2; step++) {
      const extra = createEntity(`Extra ${step}`);
      doc().mutate(
        'Insert',
        (draft) => {
          draft.entities.set(extra.entity.id, extra.entity);
          draft.rootOrder.splice(0, 0, extra.entity.id);
        },
        { coalesceKey: 'insert' },
      );
    }

    expect(scene().rootOrder).toHaveLength(3);
    const entry = doc().past.at(-1);
    expect(entry?.patches.filter((patch) => patch.op !== 'replace').length).toBeGreaterThan(0);

    doc().undo();
    expect(scene().rootOrder).toHaveLength(1);
    doc().redo();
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
    addEntity(cube);
    addEntity(other);
    const seen = doc().changesSince(0).revision;

    // No light in the document yet, so this adds the lights' table itself. Read
    // as a replaced table it was a full reconcile of the scene for one light.
    doc().mutate('Add light', (draft) => putComponent(draft, cube.entity.id, createLight('point')));

    expect(doc().changesSince(seen).entities).toEqual(new Set([cube.entity.id]));
  });

  it('gives two consumers their own delta, independently', () => {
    const a = createMeshEntity('box');
    const b = createMeshEntity('sphere');
    addEntity(a);
    addEntity(b);

    // Two consumers at the same point. Renames rather than adds, because an add
    // writes `rootOrder` and that is still a `'*'` — see the note below.
    const first = doc().changesSince(0).revision;
    const second = first;

    renameEntity(registries, b.entity.id, 'First change');
    const forFirst = doc().changesSince(first);
    expect([...(forFirst.entities as ReadonlySet<EntityId>)]).toEqual([b.entity.id]);

    renameEntity(registries, a.entity.id, 'Second change');

    // The consumer that never read is still owed both, and the other one's read
    // took nothing away from it. Under the old drained buffer it would have been
    // owed nothing at all.
    const ids = doc().changesSince(second).entities as ReadonlySet<EntityId>;
    expect([...ids].sort()).toEqual([a.entity.id, b.entity.id].sort());
  });

  /*
   * Adding or removing at the root writes `rootOrder`, which used to be answered
   * with `'*'` — so the commonest gesture in the editor degenerated into a full
   * reconcile of the scene.
   */
  it('names only what was added, not the whole scene', () => {
    addEntity(createMeshEntity('box'));
    const seen = doc().changesSince(0).revision;

    const added = createMeshEntity('sphere');
    addEntity(added);
    expect([...(doc().changesSince(seen).entities as ReadonlySet<EntityId>)]).toEqual([added.entity.id]);
  });

  it('names only what was deleted', () => {
    const keep = createMeshEntity('box');
    const gone = createMeshEntity('sphere');
    addEntity(keep);
    addEntity(gone);
    const seen = doc().changesSince(0).revision;

    deleteSelection(quiet(), sel([gone.entity.id]));

    // `rootOrder` names nothing: it is an ordering, and it decides what the
    // hierarchy lists rather than what is drawn. What left is named by the
    // `entities.<id>` removal in the same mutation.
    expect([...(doc().changesSince(seen).entities as ReadonlySet<EntityId>)]).toEqual([gone.entity.id]);
  });

  it('reports a pure reorder as structural but touching nothing', () => {
    const a = createMeshEntity('box');
    const b = createMeshEntity('sphere');
    addEntity(a);
    addEntity(b);
    const seen = doc().changesSince(0).revision;
    const structure = doc().structureRevision;

    doc().mutate('Reorder', (draft) => {
      draft.rootOrder.reverse();
    });

    // The hierarchy has to redraw its list; the binder has nothing to do, since
    // the order of `rootOrder` changes nothing about the scene graph.
    expect((doc().changesSince(seen).entities as ReadonlySet<EntityId>).size).toBe(0);
    expect(doc().structureRevision).toBeGreaterThan(structure);
  });

  it('says nothing changed when nothing has', () => {
    addEntity(createMeshEntity('box'));
    const seen = doc().changesSince(0).revision;

    const again = doc().changesSince(seen);
    expect((again.entities as ReadonlySet<EntityId>).size).toBe(0);
    expect(again.environment).toBe(false);
    expect(again.materials).toBe(false);
    expect(again.prefabs).toBe(false);
    expect(again.revision).toBe(seen);
  });

  it('answers a consumer that has fallen too far behind with everything', () => {
    const cube = createMeshEntity('box');
    addEntity(cube);
    const stale = doc().changesSince(0).revision;

    // More than the ring holds. Merging that many deltas costs more than one
    // full reconcile, so the useful answer is "re-read".
    for (let step = 0; step < 300; step++) renameEntity(registries, cube.entity.id, `Name ${step}`);

    expect(doc().changesSince(stale).entities).toBe('*');
  });

  it('reports the environment apart from the entities', () => {
    addEntity(createMeshEntity('box'));
    const seen = doc().changesSince(0).revision;

    doc().mutate('Fog', (draft) => {
      draft.environment.fogEnabled = true;
    });

    const changes = doc().changesSince(seen);
    expect(changes.environment).toBe(true);
    expect((changes.entities as ReadonlySet<EntityId>).size).toBe(0);
  });

  it('reports a library change without naming an entity', () => {
    addEntity(createMeshEntity('box'));
    const seen = doc().changesSince(0).revision;

    // Editing a material touches no entity and still changes what is drawn.
    doc().noteLibraryChange('materials');

    const changes = doc().changesSince(seen);
    expect(changes.materials).toBe(true);
    expect((changes.entities as ReadonlySet<EntityId>).size).toBe(0);
  });

  it('keeps the two asset tables apart, because they need opposite answers', () => {
    const seen = doc().changesSince(0).revision;
    doc().noteLibraryChange('prefabs');

    // A material edit invalidates a knowable set of bindings and the binder
    // hands it back; a prefab edit changes what the expansion *produces*, so
    // there is nothing to name and the pass has to be full. One flag for both
    // would force the expensive answer on the common case.
    const changes = doc().changesSince(seen);
    expect(changes.prefabs).toBe(true);
    expect(changes.materials).toBe(false);
  });

  it('tells everyone to re-read when a document is loaded', () => {
    addEntity(createMeshEntity('box'));
    const seen = doc().changesSince(0).revision;

    doc().replaceScene(createEmptyScene());

    // A delta cannot express "this is a different document".
    expect(doc().changesSince(seen).entities).toBe('*');
  });

  it('carries an undo like any other change', () => {
    const cube = createMeshEntity('box');
    addEntity(cube);
    renameEntity(registries, cube.entity.id, 'Renamed');
    const seen = doc().changesSince(0).revision;
    const marker = doc().revision;

    doc().undo();

    // The log's counter climbs while the save marker goes back down: two ideas,
    // two numbers. Sharing one would make an undo look like a rewind of the log,
    // and every consumer would miss the change.
    const changes = doc().changesSince(seen);
    expect(changes.revision).toBeGreaterThan(seen);
    expect(doc().revision).toBeLessThan(marker);
    expect([...(changes.entities as ReadonlySet<EntityId>)]).toEqual([cube.entity.id]);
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
    const state = doc();
    return { structure: state.structureRevision, component: state.componentRevision };
  };

  const meshComponentId = (entityId: EntityId) =>
    assertDefined(
      componentsOf(registries, scene(), entityId).find((component) => component.type === 'mesh'),
      'its mesh',
    ).id;

  it('counts a value written inside a component as a component change only', () => {
    const cube = createMeshEntity('box');
    addEntity(cube);
    const componentId = meshComponentId(cube.entity.id);
    const before = revisions();

    setComponentNestedField(registries, quiet(), cube.entity.id, componentId, ['material', 'roughness'], 0.3);

    // The hierarchy lists nothing that moved — a roughness is not a row, not an
    // icon and not a name.
    expect(revisions().structure).toBe(before.structure);
    expect(revisions().component).toBeGreaterThan(before.component);
  });

  it('counts adding a component as both', () => {
    const cube = createMeshEntity('box');
    addEntity(cube);
    const before = revisions();

    addComponentWithDependencies(registries, cube.entity.id, 'light');

    // Both, and the hierarchy half is earned: `iconFor` picks the row's icon
    // from which components the entity carries.
    expect(revisions().structure).toBeGreaterThan(before.structure);
    expect(revisions().component).toBeGreaterThan(before.component);
  });

  it('counts removing a component as both', () => {
    const cube = createMeshEntity('box');
    addEntity(cube);
    const componentId = meshComponentId(cube.entity.id);
    const before = revisions();

    removeComponent(cube.entity.id, componentId);

    expect(revisions().structure).toBeGreaterThan(before.structure);
    expect(revisions().component).toBeGreaterThan(before.component);
  });

  it('counts a transform as neither', () => {
    const cube = createMeshEntity('box');
    addEntity(cube);
    const before = revisions();

    setTransform(registries, cube.entity.id, { position: [1, 2, 3] });

    // The one edit that changes nothing anyone lists, which is what makes a
    // gizmo drag free for both panels.
    expect(revisions()).toEqual(before);
  });

  it('moves the component counter on undo, so a taken-back edit reaches the panel', () => {
    const cube = createMeshEntity('box');
    addEntity(cube);
    const componentId = meshComponentId(cube.entity.id);
    setComponentNestedField(registries, quiet(), cube.entity.id, componentId, ['material', 'roughness'], 0.3);
    const before = revisions();

    doc().undo();

    // Without this the Inspector went on showing the value that had just been
    // taken back: no dependency it watched could move on a component write.
    expect(revisions().component).toBeGreaterThan(before.component);
  });
});

describe('components that cannot sit together', () => {
  it('refuses a mesh on an entity already drawing a model', () => {
    const model = createModelEntity(fixedId('asset', 'chair'), 'Chair');
    addEntity(model);

    addComponentWithDependencies(registries, model.entity.id, 'mesh');

    // Both draw, both hang from the same container, and both get drawn — so
    // "Add Component ▸ Mesh" on an import used to put a grey 1×1×1 box through
    // it, which reads as the model having been duplicated.
    expect(componentsOf(registries, scene(), model.entity.id).map((c) => c.type)).toEqual(['model']);
  });

  it('refuses a model on an entity already drawing a mesh', () => {
    const cube = createMeshEntity('box');
    addEntity(cube);

    // The table is read both ways round, so neither order has to be written out.
    addComponentWithDependencies(registries, cube.entity.id, 'model');

    expect(componentsOf(registries, scene(), cube.entity.id).map((c) => c.type)).toEqual(['mesh']);
  });

  it('refuses a second Camera, which only the menu used to refuse', () => {
    // The menu was one caller: a shortcut or a script reaching the command
    // could add the second one it never offered.
    const eye = addEntity(createEntity('Eye', [cameraType.create()]));

    addComponentWithDependencies(registries, eye, 'camera');

    expect(componentsOf(registries, scene(), eye).map((c) => c.type)).toEqual(['camera']);
  });

  it('adds a second Collider and a second Script, which stack', () => {
    const crate = addEntity(createEntity('Crate', [colliderType.create(), scriptType.create()]));

    addComponentWithDependencies(registries, crate, 'collider');
    addComponentWithDependencies(registries, crate, 'script');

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
    addEntity(empty);

    addComponentWithDependencies(registries, empty.entity.id, 'playerController');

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
    addEntity(ball);

    addComponentWithDependencies(registries, ball.entity.id, 'playerController');

    expect(findComponent(scene(), ball.entity.id, 'collider')).toMatchObject({
      shape: { kind: 'sphere' },
    });
  });

  it('still gives the body a kinematic type', () => {
    // Unchanged, and asserted beside the new rule because both live in the same
    // loop: a character is moved by the controller, so forces must not fight it.
    const empty = createEntity('Player');
    addEntity(empty);

    addComponentWithDependencies(registries, empty.entity.id, 'playerController');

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
  afterEach(() => useDocumentStore.getState().notePrefabs(new Map()));

  /** An empty entity "Cart", in the document, with these under it. */
  function cartOver(...children: ReturnType<typeof createEntity>[]): EntityId {
    const cart = addEntity(createEntity('Cart'));
    for (const child of children) addEntity(child, cart);
    return cart;
  }

  const withCollider = () => {
    const wheel = createMeshEntity('sphere');
    wheel.components.push(colliderType.create());
    return wheel;
  };

  it('brings no Collider to an entity whose children carry them', () => {
    const cart = cartOver(withCollider(), withCollider());

    addComponentWithDependencies(registries, cart, 'rigidbody');

    expect(componentsOf(registries, scene(), cart).map((c) => c.type)).toEqual(['rigidbody']);
  });

  it('still brings one to an entity with nothing to collide with', () => {
    const cart = cartOver(createMeshEntity('sphere'));

    addComponentWithDependencies(registries, cart, 'rigidbody');

    expect(componentsOf(registries, scene(), cart).map((c) => c.type)).toEqual(['rigidbody', 'collider']);
  });

  it('counts no child that has a body of its own', () => {
    const trailer = withCollider();
    trailer.components.push(rigidbodyType.create());
    const cart = cartOver(trailer);

    addComponentWithDependencies(registries, cart, 'rigidbody');

    expect(componentsOf(registries, scene(), cart).map((c) => c.type)).toEqual(['rigidbody', 'collider']);
  });

  it('sees the colliders inside a prefab placed under it', () => {
    const crate = withCollider();
    const CRATE = fixedId('asset', 'crate');
    useDocumentStore.getState().notePrefabs(
      new Map([[CRATE, { ...prefabWith('Crate', [crate], crate.entity.id), id: CRATE }]]),
    );
    const cart = cartOver(createEntity('Crate', [createPrefabInstance(CRATE)]));

    addComponentWithDependencies(registries, cart, 'rigidbody');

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
    const cube = addEntity(createMeshEntity('box'));

    addComponentWithDependencies(registries, cube, 'joint');

    expect(componentsOf(registries, scene(), cube).map((c) => c.type)).toEqual(['mesh', 'rigidbody', 'collider', 'joint']);
    expect(findComponent(scene(), cube, 'rigidbody')?.bodyType).toBe('dynamic');
  });

  it('brings none to a child of a body', () => {
    const door = createMeshEntity('box');
    door.components.push(rigidbodyType.create(), colliderType.create());
    const hinge = addEntity(createEntity('Hinge'), addEntity(door));

    addComponentWithDependencies(registries, hinge, 'joint');

    expect(componentsOf(registries, scene(), hinge).map((c) => c.type)).toEqual(['joint']);
  });

  it('brings none to an entity that has a Rigid Body', () => {
    const cart = addEntity(createEntity('Cart', [rigidbodyType.create()]));

    addComponentWithDependencies(registries, cart, 'joint');

    expect(componentsOf(registries, scene(), cart).map((c) => c.type)).toEqual(['rigidbody', 'joint']);
  });
});

/*
 * A component names another entity by id — a joint its Connected Body, a
 * script its target — so a copy made with that entity names the copy, as
 * prefab expansion already does.
 */
describe('references to the entities copied with them', () => {
  afterEach(() => useDocumentStore.getState().notePrefabs(new Map()));

  /** A Frame, and a Door jointed to it. */
  function doorway(): { frame: EntityId; door: EntityId } {
    const frame = addEntity(createEntity('Frame', [colliderType.create()]));
    const door = addEntity(
      createEntity('Door', [rigidbodyType.create(), { ...jointType.create(), connectedEntity: frame }]),
    );
    return { frame, door };
  }

  const copyOf = (name: string): EntityId =>
    assertDefined(
      [...scene().entities.values()].find((entity) => entity.name === name)?.id,
      `the entity called "${name}"`,
    );

  it('duplicating a joint with its Connected Body names the copy; duplicating it alone keeps the original', () => {
    const { frame, door } = doorway();

    duplicateSelection(registries, sel([door, frame]));

    const copiedFrame = copyOf('Frame (1)');
    expect(copiedFrame).toBeDefined();
    expect(findComponent(scene(), copyOf('Door (1)'), 'joint')?.connectedEntity).toBe(copiedFrame);
    // The originals keep theirs.
    expect(findComponent(scene(), door, 'joint')?.connectedEntity).toBe(frame);

    doc().undo();
    expect([...scene().entities.keys()].sort()).toEqual([door, frame].sort());

    duplicateSelection(registries, sel([door]));
    expect(findComponent(scene(), copyOf('Door (1)'), 'joint')?.connectedEntity).toBe(frame);
  });

  it("a script's entity property follows the copy too", () => {
    const turret = addEntity(createEntity('Turret'));
    const AIM = fixedId('asset', 'aim');
    const brain = addEntity(
      createEntity('Brain', [{ ...scriptType.create(), assetId: AIM, props: { target: turret } }]),
      turret,
    );

    duplicateSelection(registries, sel([turret]));

    const copy = copyOf('Turret (1)');
    const copiedTurret = assertDefined(scene().entities.get(copy), 'the copied turret');
    const copiedBrain = assertDefined(copiedTurret.children[0], 'the copied brain');
    expect(copiedBrain).not.toBe(brain);
    expect(findComponent(scene(), copiedBrain, 'script')?.props['target']).toBe(copy);
  });

  it("a water surface's light follows the copy too", () => {
    const lamp = addEntity(createEntity('Lamp', [createLight('directional')]));
    const pond = addEntity(createEntity('Pond', [{ ...waterType.create(), sun: { kind: 'light', entity: lamp } }]), lamp);

    duplicateSelection(registries, sel([lamp]));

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
    useDocumentStore.getState().notePrefabs(
      new Map([[DOORWAY, { ...prefabWith('Doorway', [frame, door], frame.entity.id), id: DOORWAY }]]),
    );
    const host = addEntity(createEntity('Doorway', [createPrefabInstance(DOORWAY)]));

    unpackPrefabInstance(registries, quiet(), host);

    const unpackedFrame = copyOf('Frame');
    expect(unpackedFrame).toBeDefined();
    expect(unpackedFrame).not.toBe(instancedId(host, frame.entity.id));
    expect(findComponent(scene(), copyOf('Door'), 'joint')?.connectedEntity).toBe(unpackedFrame);
  });
});

/*
 * A load prunes nothing: it hands over a whole document and leaves the
 * selection as it was. Revert puts the selection through the rule an edit uses,
 * since one selected id naming nothing leaves the Inspector blank.
 */
describe('a selection after a scene swap', () => {
  it("keeps an id whose entity is there, and one whose instance's owner is", () => {
    const wall = addEntity(createEntity('Wall'));
    const crate = addEntity(createEntity('Crate'));
    const inside = instancedId(crate, LID);

    expect(pruneSelection(scene(), [wall, inside])).toEqual([wall, inside]);
  });

  it('drops an id that names nothing', () => {
    const wall = addEntity(createEntity('Wall'));

    expect(pruneSelection(scene(), [wall, GONE, instancedId(GONE, LID)])).toEqual([wall]);
  });

  it('hands back the same array when nothing went, so no subscriber sees a change', () => {
    const wall = addEntity(createEntity('Wall'));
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
      rendering: createRenderingSettings(),
    });
    binder.sync(expandedScene(registries).scene);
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
    const entityId = addEntity(template);

    fitColliderToMesh(registries, quiet(), entityId, colliderId, drawnBinder());

    const fitted = colliderOf(entityId, colliderId);
    if (fitted.shape.kind !== 'sphere') throw new Error('not a sphere');
    expect(Math.abs(fitted.shape.radius - 1)).toBeLessThan(1e-6);
    fitted.shape.center.forEach((value) => expect(Math.abs(value)).toBeLessThan(1e-6));
    expect(fitted.isSensor).toBe(true);
    expect(fitted.material.friction).toBe(0.2);

    doc().undo();
    const before = colliderOf(entityId, colliderId);
    expect(before.shape.kind === 'sphere' && before.shape.radius).toBe(0.5);
  });

  it('fits its own entity’s meshes, never its children’s', () => {
    const { template, colliderId } = grownSphere();
    const above = createMeshEntity('box');
    above.entity.transform.position = [0, 3, 0];
    const entityId = addEntity(template);
    addEntity(above, entityId);

    fitColliderToMesh(registries, quiet(), entityId, colliderId, drawnBinder());

    const fitted = colliderOf(entityId, colliderId);
    expect(fitted.shape.kind === 'sphere' && Math.abs(fitted.shape.radius - 1)).toBeLessThan(1e-6);
  });

  it('says so, and writes nothing, when the entity draws no mesh of its own', () => {
    const collider = colliderType.create();
    const entityId = addEntity(createEntity('Shelf', [collider]));
    const { revision } = doc();

    const notifications = createNotificationsService();
    fitColliderToMesh(registries, notifications, entityId, collider.id, drawnBinder());

    expect(doc().revision).toBe(revision);
    const warnings = notifications.store.getState().toasts.filter((toast) => toast.kind === 'warning');
    expect(warnings).toHaveLength(1);
    expect(`${warnings[0]?.title} ${warnings[0]?.description}`).toContain('"Shelf"');
  });
});
