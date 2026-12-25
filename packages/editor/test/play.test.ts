import {
  assertDefined,
  colliderType,
  createColliderShape,
  createEmptyScene,
  createEntity,
  createMaterial,
  createMeshEntity,
  createModelEntity,
  createPhysicsMaterial,
  createPrefabInstance,
  findComponent,
  findComponentById,
  fixedId,
  instancedId,
  meshType,
  rigidbodyType,
  type AssetId,
  type ComponentDoc,
  type EntityId,
  type EntityTemplate,
  type MaterialDef,
  type PhysicsMaterialDef,
  type SceneDoc,
  materialKind,
  physicsMaterialKind,
  prefabKind,
} from '@three-studio/core';
import type { Toast } from '@three-studio/ui';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock, type MockInstance } from 'vitest';
import { selectUndoLabel } from '../src/services/documents';
import { prefabWith, sceneWith } from '../../core/test/fixtures';
import { contextFor, currentContext, type Command, type EditorContext } from '../src/commands/command';
import {
  addEmpty,
  deleteSelected,
  duplicate,
  group,
  openCommandPalette,
  redo,
  rename,
  save,
  toggleVisibility,
  undo,
} from '../src/commands/editCommands';
import { effectiveComponent, inspectorSignature, linkedAsset } from '../src/inspector/buildInspector';
import { paneEntriesFor } from '../src/inspector/panes';
import type { EditorServices } from '../src/services/services';
import type { FileWrite } from '../src/state/history';
import { commandEntry } from '../src/shell/commandEntry';
import { paletteEntries } from '../src/shell/palette';
import { STOP_TO_EDIT } from '../src/state/sceneLock';
import { keepTunedValues, launchSnapshot, readPlayInputs } from '../src/viewport/PlaySession';
import { builtInRegistries } from './registries';
import { testServices, seedDocuments, watchSaves } from './services';
import { deleteAsset, newFolder, newPhysicsMaterial, newScript, revealAsset } from '../src/commands/assetCommands';
import {
  captureDevices,
  copyDeviceLink,
  deviceServerPort,
  launchOnDevices,
  newDeviceLink,
  openDevicePage,
  reclaimDevicePort,
  stopDeviceServer,
  toggleDeviceStats,
  toggleForceWebGL,
  toggleLiveReload,
} from '../src/commands/deviceCommands';
import { runExport } from '../src/commands/exportCommands';
import { unpackModel } from '../src/commands/modelCommands';
import {
  keepTuning,
  play as playCommand,
  playFullScreen,
  stepFrame,
  stop as stopCommand,
  togglePause,
} from '../src/commands/playCommands';
import {
  applyPrefabOverrides,
  createPrefab,
  createPrefabVariant,
  revealPrefab,
  revertEntityOverride,
  revertPrefabOverrides,
  selectInstanceOwner,
  selectPrefabInstances,
  unpackPrefab,
} from '../src/commands/prefabCommands';
import { closeProject, openProject, packageProject, projectSettings, studioSettings } from '../src/commands/projectCommands';
import {
  resetLayout,
  saveLayout,
  toggleAnimated,
  toggleGizmos,
  toggleGrid,
  togglePhysicsDebug,
  toggleSnap,
  toggleStats,
} from '../src/commands/viewCommands';
import {
  deleteScene,
  duplicateScene,
  newScene,
  openScene,
  openSceneInNewWindow,
  renameScene,
  revealScene,
  revertScene,
  saveSceneAs,
  sceneSettings,
  setStartScene,
} from '../src/commands/sceneFileCommands';

const registries = builtInRegistries();

/*
 * The play service: the transport, the scene lock it pushes into the document,
 * the one toast that says a refusal, and what a Play tunes.
 *
 * From the press of Play until Stop, nothing edits the scene document. Stop
 * used to put back a copy taken at the press and keep the history, so an edit
 * made during Play vanished at Stop while its undo entry stayed, ready to apply
 * its patches to a document they were never made against. The document now
 * refuses the edit, and says so once, in a toast that goes at Stop. What it
 * still takes during Play is what does not edit the scene: an asset edit riding
 * the scene's stack, a load, a restore, a save.
 *
 * Each test makes its own window's services.
 */

const PREFAB_ID = fixedId('asset', 'crate-prefab');
const ICE = fixedId('asset', 'ice');
const STONE = fixedId('asset', 'stone');
const stone = createMaterial('#777777');
const rough: MaterialDef = { ...stone, roughness: 0.2 };
const glossy: MaterialDef = { ...stone, roughness: 0.9 };
/** The material writes riding the two entries, the one Undo would take back and the one Redo would make again. */
const undoable: FileWrite = { kind: 'material', asset: STONE, name: 'Stone', before: stone, after: rough };
const redoable: FileWrite = { kind: 'material', asset: STONE, name: 'Stone', before: rough, after: glossy };

/** Every promise already settled has run its callbacks: each file write asked has landed. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A Cube with a Rigid Body of mass 1 and a Collider, as Add Component makes them. */
function cube(name = 'Cube'): EntityTemplate {
  const template = createMeshEntity('box');
  template.entity.name = name;
  template.components.push(rigidbodyType.create(), colliderType.create());
  return template;
}

function componentOf<T extends ComponentDoc['type']>(template: EntityTemplate, type: T) {
  const found = template.components.find((component): component is Extract<ComponentDoc, { type: T }> => component.type === type);
  if (!found) throw new Error(`"${template.entity.name}" has no ${type}.`);
  return found;
}

describe('the play service', () => {
  let services: EditorServices;
  const entityOf = (id: EntityId) => assertDefined(services.documents.content().entities.get(id), 'the entity');
  const x = (id: EntityId) => entityOf(id).transform.position[0];
  const toasts = () => services.notifications.store.getState().toasts;
  const toast = (at = 0): Toast => assertDefined(toasts()[at], `toast ${at}`);
  const play = () => services.play.play();
  const pause = () => services.play.togglePause();
  const stop = () => services.play.stop();
  const playState = () => services.play.store.getState().playState;

  let first: EntityId;
  let second: EntityId;
  /** A prefab instance carrying an override. */
  let crate: EntityId;
  /** The entity that instance produces, by its expanded id. */
  let produced: EntityId;
  /** A model entity that still draws its whole file. */
  let chair: EntityId;
  /** The asset writes a scene-writing gesture can make before it reaches the document. */
  let recorded: {
    savePrefab: Mock<() => Promise<void>>;
    saveMaterial: Mock<(assetId: AssetId, material: MaterialDef) => Promise<void>>;
    createPrefab: Mock<() => Promise<AssetId>>;
    createMaterial: Mock<() => Promise<AssetId>>;
  };
  let consoleError: MockInstance<typeof console.error>;
  /** Every document write of the test's window, answered by kind. */
  let saves: ReturnType<typeof watchSaves>;

  beforeEach(async () => {
    services = testServices({ registries });
    services.documents.select([]);

    const inside = createMeshEntity('box');
    recorded = {
      savePrefab: vi.fn(async () => {}),
      // Into the table, as the service's own write does: an undo compares the
      // file with what its step left there.
      saveMaterial: vi.fn(async (assetId: AssetId, material: MaterialDef) => {
        seedDocuments(services.assets, materialKind, new Map(services.assets.library(materialKind).documents).set(assetId, material));
      }),
      createPrefab: vi.fn(async () => fixedId('asset', 'new-prefab')),
      createMaterial: vi.fn(async () => fixedId('asset', 'new-material')),
    };
    // Filed under its own id, as the main process reads a prefab.
    seedDocuments(services.assets, prefabKind, new Map([[PREFAB_ID, { ...prefabWith('Crate', [inside], inside.entity.id), id: PREFAB_ID }]]));
    seedDocuments(services.assets, materialKind, new Map([[STONE, stone]]));
    saves = watchSaves(services.assets).on(prefabKind, recorded.savePrefab).on(materialKind, recorded.saveMaterial);
    vi.spyOn(services.assets, 'createDocument').mockImplementation((kind) =>
      kind.id === prefabKind.id ? recorded.createPrefab() : recorded.createMaterial(),
    );

    const a = createMeshEntity('box');
    const b = createMeshEntity('sphere');
    const instance = createEntity('Crate', [
      { ...createPrefabInstance(PREFAB_ID), overrides: { [inside.entity.id]: { name: 'Renamed' } } },
    ]);
    const model = createModelEntity(fixedId('asset', 'chair-model'), 'Chair');
    first = a.entity.id;
    second = b.entity.id;
    crate = instance.entity.id;
    produced = instancedId(crate, inside.entity.id);
    chair = model.entity.id;
    services.documents.load(sceneWith([a, b, instance, model]));
    // Two edits, the second undone: Undo and Redo both have something to act on.
    services.documents.mutate('Move first', (scene) => void (entityIn(scene, first).transform.position[0] = 1), { writes: [undoable] });
    services.documents.mutate('Move second', (scene) => void (entityIn(scene, second).transform.position[0] = 2), { writes: [redoable] });
    services.documents.undo();
    await settle();
    vi.clearAllMocks();
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    stop();
    vi.restoreAllMocks();
  });

  const entityIn = (scene: SceneDoc, id: EntityId) =>
    assertDefined(scene.entities.get(id), 'the entity');

  /** What the document holds, by identity. */
  function held() {
    const { content: scene, past, future, revision } = services.documents.store.getState().scene;
    return { scene, past, future, revision };
  }

  describe('the transport', () => {
    it('locks the scene from the press of Play until Stop, through Pause', () => {
      expect(services.documents.locked()).toBe(false);
      play();
      expect(services.documents.locked()).toBe(true);
      pause();
      expect(playState()).toBe('paused');
      expect(services.documents.locked()).toBe(true);
      pause();
      expect(playState()).toBe('playing');
      stop();
      expect(services.documents.locked()).toBe(false);
      expect(playState()).toBe('stopped');
    });

    it('locks the document before anyone hears the press, and unlocks it before anyone hears Stop', () => {
      const heard: [string, boolean][] = [];
      services.play.store.subscribe((state) => heard.push([state.playState, services.documents.locked()]));

      play();
      stop();

      expect(heard).toEqual([
        ['playing', true],
        ['stopped', false],
      ]);
    });

    it('pauses nothing while stopped, and asks for full screen with Play Full Screen alone', () => {
      pause();
      expect(playState()).toBe('stopped');

      services.play.play({ fullScreen: true });
      expect(services.play.store.getState().fullScreen).toBe(true);
      stop();
      expect(services.play.store.getState().fullScreen).toBe(false);
    });

    it('takes one step when asked, once', () => {
      expect(services.play.consumeStep()).toBe(false);
      services.play.requestStep();
      expect(services.play.consumeStep()).toBe(true);
      expect(services.play.consumeStep()).toBe(false);
    });

    it('is a window’s own: another window’s Play locks nothing of this one’s transport', () => {
      const other = testServices({ registries });
      other.play.play();
      expect(playState()).toBe('stopped');
      expect(other.play.store.getState().playState).toBe('playing');
      other.play.stop();
    });

    it('sends the inputs the press read while running, and what Play would run otherwise', () => {
      const pressed = readPlayInputs(services);
      services.play.setRunning(pressed);
      expect(launchSnapshot(services)).toBe(pressed);

      services.play.setRunning(null);
      expect(launchSnapshot(services)).not.toBe(pressed);
      expect(launchSnapshot(services).entry.scene).toBe(services.documents.content());
    });
  });

  describe('the document while the game runs', () => {
    it.each([
      ['playing', () => play()],
      ['paused', () => (play(), pause())],
    ])('refuses an edit while %s, before its recipe runs', async (_state, enter) => {
      enter();
      const before = held();
      const recipe = vi.fn();

      services.documents.mutate('Probe', recipe, { writes: [redoable] });
      await settle();

      expect(recipe).not.toHaveBeenCalled();
      expect(recorded.saveMaterial).not.toHaveBeenCalled();
      expect(held()).toEqual(before);
      expect(services.documents.content()).toBe(before.scene);
      expect(services.documents.store.getState().scene.past).toBe(before.past);
      expect(services.documents.store.getState().scene.future).toBe(before.future);
      expect(toasts()).toHaveLength(1);
      expect(toast()).toMatchObject({ kind: 'warning', title: 'Stop the game to edit the scene' });
      expect(toast().actions).toEqual([{ label: 'Stop', primary: true, onClick: expect.any(Function) }]);
      // The backstop names what reached it: every gesture is meant to ask the
      // lock first, so whatever arrives here is one that forgot.
      expect(consoleError).toHaveBeenCalledTimes(1);
      expect(String(consoleError.mock.calls[0]?.[0])).toContain('"Probe"');
    });

    it('takes the same edit once stopped', () => {
      play();
      services.documents.mutate('Probe', (scene) => void (entityIn(scene, first).transform.position[0] = 7));
      expect(x(first)).toBe(1);

      stop();
      const revision = services.documents.store.getState().scene.revision;
      services.documents.mutate('Probe', (scene) => void (entityIn(scene, first).transform.position[0] = 7));

      expect(x(first)).toBe(7);
      expect(services.documents.store.getState().scene.revision).toBe(revision + 1);
      expect(services.documents.store.getState().scene.past.at(-1)?.label).toBe('Probe');
    });

    it('neither undoes nor redoes, and writes no file', async () => {
      play();
      const before = held();

      services.documents.undo();
      services.documents.redo();
      await settle();

      expect(held()).toEqual(before);
      expect(services.documents.content()).toBe(before.scene);
      expect(x(first)).toBe(1);
      expect(x(second)).toBe(0);
      expect(recorded.saveMaterial).not.toHaveBeenCalled();
      expect(toasts()).toHaveLength(1);
    });

    it('undoes and redoes again once stopped', async () => {
      play();
      services.documents.undo();
      services.documents.redo();
      stop();

      services.documents.undo();
      await settle();
      expect(x(first)).toBe(0);
      expect(recorded.saveMaterial.mock.calls).toEqual([[STONE, stone]]);

      services.documents.redo();
      services.documents.redo();
      await settle();
      expect(x(first)).toBe(1);
      expect(x(second)).toBe(2);
      expect(recorded.saveMaterial.mock.calls).toEqual([[STONE, stone], [STONE, rough], [STONE, glossy]]);
    });
  });

  describe('what the lock leaves alone while the game runs', () => {
    it('an asset edit riding the scene’s stack', async () => {
      play();
      const revision = services.documents.store.getState().scene.revision;

      services.documents.recordWrites('Edit material Stone', [redoable]);
      await settle();

      expect(recorded.saveMaterial).toHaveBeenLastCalledWith(STONE, glossy);
      expect(services.documents.store.getState().scene.past.at(-1)).toMatchObject({ label: 'Edit material Stone', writes: [redoable] });
      expect(services.documents.store.getState().scene.future).toEqual([]);
      expect(services.documents.store.getState().scene.revision).toBe(revision + 1);
      expect(toasts()).toEqual([]);
    });

    it('a load, an identity adopted and a save', () => {
      const other = sceneWith([createMeshEntity('box')]);
      play();

      services.documents.load(other);
      expect(services.documents.content()).toBe(other);
      expect(services.documents.store.getState().scene.past).toEqual([]);

      services.documents.adoptIdentity({ id: fixedId('scene', 'copy'), name: 'Copy' });
      expect(services.documents.content()).toMatchObject({ id: 'copy', name: 'Copy' });

      services.documents.sceneSaved(services.documents.store.getState().scene.revision);
      expect(services.documents.store.getState().scene.savedRevision).toBe(services.documents.store.getState().scene.revision);

      expect(toasts()).toEqual([]);
      expect(consoleError).not.toHaveBeenCalled();
    });
  });

  describe('the toast that says it', () => {
    const refuse = () => services.documents.mutate('Probe', () => {});

    it('is one toast however many refusals, replaced where it stands', () => {
      play();
      refuse();
      const shown = toast().id;

      refuse();
      services.documents.undo();

      expect(toasts()).toHaveLength(1);
      expect(toast().id).toBe(shown);
    });

    it('stops the game from its action, and goes with the lock', () => {
      play();
      refuse();

      assertDefined(toast().actions?.[0], 'Stop').onClick();

      expect(playState()).toBe('stopped');
      expect(services.documents.locked()).toBe(false);
      expect(toasts()).toEqual([]);
    });

    it('goes at Stop, and comes back with a refusal in the next Play', () => {
      play();
      refuse();
      pause();
      expect(toasts()).toHaveLength(1);

      stop();
      expect(toasts()).toEqual([]);

      play();
      expect(toasts()).toEqual([]);
      refuse();
      expect(toasts()).toHaveLength(1);
    });

    it('is shown anew at the next refusal once the person has closed it', () => {
      play();
      refuse();
      const closed = toast().id;
      services.notifications.dismiss(closed);

      refuse();

      expect(toasts()).toHaveLength(1);
      expect(toast().id).not.toBe(closed);
    });

    it('is not said while stopped: nobody holds the lock', () => {
      refuse();
      expect(toasts()).toEqual([]);
    });
  });

  /*
   * The commands. A gesture that writes the scene is refused by its `can()`,
   * before anything is asked or written: Create Prefab asks for a name and
   * writes the prefab, Apply Overrides writes the prefab, Unpack Model loads the
   * file and may ask to confirm — all before they reach the document, whose
   * refusal would come too late for any of it.
   */
  describe('the commands that write the scene', () => {
    /** Each command that writes the scene, in a context of the fixture where it acts. */
    const writers = (): (readonly [Command, EditorContext])[] => [
      [undo, currentContext(registries, services)],
      [redo, currentContext(registries, services)],
      [duplicate, contextFor(registries, services, [first])],
      [deleteSelected, contextFor(registries, services, [first])],
      [toggleVisibility, contextFor(registries, services, [first])],
      [group, contextFor(registries, services, [first])],
      [rename, contextFor(registries, services, [first])],
      [createPrefab, contextFor(registries, services, [first])],
      [applyPrefabOverrides, contextFor(registries, services, [crate])],
      [revertPrefabOverrides, contextFor(registries, services, [crate])],
      [unpackPrefab, contextFor(registries, services, [crate])],
      [revertEntityOverride, contextFor(registries, services, [produced])],
      [unpackModel, contextFor(registries, services, [chair])],
      [keepTuning, currentContext(registries, services)],
      [addEmpty, currentContext(registries, services)],
    ];
    /**
     * Every other command. A command added later joins one of the two lists,
     * or the first test below fails: which side it is on is a decision, not a
     * default.
     */
    const OTHERS: readonly Command[] = [
      save,
      openCommandPalette,
      createPrefabVariant,
      selectPrefabInstances,
      newScene,
      saveSceneAs,
      revertScene,
      duplicateScene,
      renameScene,
      openScene,
      openSceneInNewWindow,
      setStartScene,
      sceneSettings,
      revealScene,
      deleteScene,
      revealAsset,
      deleteAsset,
      newFolder,
      newScript,
      newPhysicsMaterial,
      runExport,
      playCommand,
      playFullScreen,
      stopCommand,
      togglePause,
      stepFrame,
      launchOnDevices,
      stopDeviceServer,
      deviceServerPort,
      reclaimDevicePort,
      copyDeviceLink,
      openDevicePage,
      newDeviceLink,
      toggleLiveReload,
      toggleDeviceStats,
      captureDevices,
      toggleForceWebGL,
      revealPrefab,
      selectInstanceOwner,
      openProject,
      closeProject,
      packageProject,
      projectSettings,
      studioSettings,
      resetLayout,
      saveLayout,
      toggleSnap,
      toggleGizmos,
      toggleGrid,
      toggleAnimated,
      toggleStats,
      togglePhysicsDebug,
    ];

    // With something tuned to keep, for Keep Tuned Values to act on.
    beforeEach(() =>
      services.play.tuneComponentField(first, { ...meshType.create(), id: fixedId('component', 'any') }, ['castShadow'], false),
    );

    it('are fifteen, and every other command is listed as one that does not', () => {
      const ids = writers().map(([command]) => command.id);
      expect(ids).toHaveLength(15);
      expect(OTHERS).toHaveLength(52);
      const all = registries.commands.values().map((command) => command.id);
      expect([...ids, ...OTHERS.map((command) => command.id)].sort()).toEqual(all.sort());
    });

    it('wait for Stop: refused before anything is asked or written, and said in one toast', () => {
      for (const [command, context] of writers()) expect(command.can(context), command.id).toBe(true);

      play();
      const before = held();
      for (const [command, context] of writers()) {
        expect(command.can(context), command.id).toBe(false);
        expect(command.waitsForStop(context), command.id).toBe(true);
        command.run(context);
      }

      expect(held()).toEqual(before);
      expect(services.documents.content()).toBe(before.scene);
      expect(services.documents.store.getState().scene.past).toBe(before.past);
      expect(services.documents.store.getState().scene.future).toBe(before.future);
      for (const [name, recorder] of Object.entries(recorded)) expect(recorder, name).not.toHaveBeenCalled();
      expect(services.dialogs.store.getState().prompt).toBeNull();
      expect(services.dialogs.store.getState().confirm).toBeNull();
      expect(services.ui.store.getState().renaming).toBeNull();
      expect(toasts()).toHaveLength(1);
      expect(toast().title).toBe('Stop the game to edit the scene');
      // Refused by their `can()`: nothing reached the document's backstop.
      expect(consoleError).not.toHaveBeenCalled();

      stop();
      for (const [command, context] of writers()) expect(command.can(context), command.id).toBe(true);
    });

    it('say nothing during Play when they would not act anyway', () => {
      play();
      const nothing = contextFor(registries, services, []);
      expect(deleteSelected.can(nothing)).toBe(false);
      expect(deleteSelected.waitsForStop(nothing)).toBe(false);
      expect(commandEntry(deleteSelected, nothing).detail).toBeUndefined();
      deleteSelected.run(nothing);

      expect(toasts()).toEqual([]);
    });

    it('grey their menu rows during Play, beside Stop to edit', () => {
      for (const [command, context] of writers()) {
        const row = commandEntry(command, context);
        expect(row.disabled, command.id).toBe(false);
        expect(row.detail, command.id).toBeUndefined();
      }

      play();
      for (const [command, context] of writers()) {
        const row = commandEntry(command, context);
        expect(row.disabled, command.id).toBe(true);
        expect(row.detail, command.id).toBe(STOP_TO_EDIT);
      }

      stop();
      for (const [command, context] of writers()) expect(commandEntry(command, context).detail, command.id).toBeUndefined();
    });

    it('leave every other command as it was, Save offered', () => {
      const context = () => contextFor(registries, services, [first]);
      const stopped = OTHERS.map((command) => command.can(context()));

      play();
      const playing = OTHERS.map((command) => command.can(context()));

      for (const command of OTHERS) expect(command.waitsForStop(context()), command.id).toBe(false);
      // Step One Frame is not among them: it waits for a pause, playing as stopped.
      const changed = OTHERS.filter((_, index) => stopped[index] !== playing[index]);
      expect(changed.map((command) => command.id)).toEqual([
        'play',
        'playFullScreen',
        'stop',
        'togglePause',
      ]);
      // The document during Play is the one Play started from, and it is unsaved.
      expect(save.can(currentContext(registries, services))).toBe(true);
    });

    it('drop out of the palette during Play, which keeps Save and Stop, and offers Pause', () => {
      services.documents.select([first]);
      const palette = () => paletteEntries(registries, currentContext(registries, services)).map((entry) => entry.id);
      expect(palette()).toEqual(expect.arrayContaining(['undo', 'redo', 'duplicate', 'delete', 'save']));
      expect(palette()).not.toContain('togglePause');

      play();
      const listed = palette();

      for (const [command] of writers()) expect(listed, command.id).not.toContain(command.id);
      expect(listed).toEqual(expect.arrayContaining(['save', 'stop', 'togglePause']));
      expect(listed).not.toContain('stepFrame');

      pause();
      expect(palette()).toEqual(expect.arrayContaining(['stop', 'togglePause', 'stepFrame']));
    });

    it('ask the play service, so a window’s own Play is the one they follow', () => {
      const other = testServices({ registries });
      other.play.play();
      // The document is the module's until it has a service of its own, so the
      // other window's lock holds it; the transport is each window's.
      expect(playCommand.can(currentContext(registries, services))).toBe(true);
      expect(stopCommand.can(currentContext(registries, other))).toBe(true);
      other.play.stop();
    });
  });

  /*
   * What a Play tunes, kept here and handed to the running world, never written
   * to the document until it is kept. The world's side is `playSession.test.ts`'s.
   */
  describe('what a Play tunes', () => {
    beforeEach(() => services.documents.load(createEmptyScene()));

    it('is what the Inspector reads during Play, and the document’s value after Stop', () => {
      const box = cube();
      services.documents.load(sceneWith([box]));
      const body = componentOf(box, 'rigidbody');
      play();

      services.play.tuneComponentField(box.entity.id, body, ['mass'], 5);

      const during = effectiveComponent(registries, services.play, box.entity.id, body);
      expect(during.type === 'rigidbody' && during.mass).toBe(5);
      stop();
      const after = effectiveComponent(registries, services.play, box.entity.id, body);
      expect(after.type === 'rigidbody' && after.mass).toBe(1);
    });

    it('brings a kind’s rows when the kind is tuned', () => {
      const box = cube();
      services.documents.load(sceneWith([box]));
      const collider = componentOf(box, 'collider');
      play();
      const before = inspectorSignature(registries, services, box.entity.id);

      services.play.tuneComponentField(box.entity.id, collider, ['shape'], createColliderShape('sphere'));

      expect(inspectorSignature(registries, services, box.entity.id)).not.toBe(before);
      const effective = effectiveComponent(registries, services.play, box.entity.id, collider);
      const labels = paneEntriesFor(registries, services, effective).entries.flatMap((entry) =>
        'path' in entry ? [entry.label] : [],
      );
      expect(labels).toContain('Radius');
    });

    it('replaces, at a path, the values tuned under it', () => {
      const box = cube();
      const collider = componentOf(box, 'collider');
      collider.shape = createColliderShape('sphere');
      services.documents.load(sceneWith([box]));
      play();

      services.play.tuneComponentField(box.entity.id, collider, ['shape', 'radius'], 0.7);
      services.play.tuneComponentField(box.entity.id, collider, ['shape'], createColliderShape('box'));
      services.play.tuneComponentField(box.entity.id, collider, ['shape'], createColliderShape('sphere'));
      services.play.tuneComponentField(box.entity.id, collider, ['shape', 'radius'], 0.9);

      const effective = effectiveComponent(registries, services.play, box.entity.id, collider);
      expect(effective.type === 'collider' && effective.shape).toEqual({ ...createColliderShape('sphere'), radius: 0.9 });
      expect(services.play.store.getState().tuned.map(({ path }) => path.join('.'))).toEqual(['shape', 'shape.radius']);
    });

    it('tunes a linked physics material’s values, and writes no file', () => {
      const ice = { ...createPhysicsMaterial(), friction: 0.05 };
      const save = vi.fn(async () => {});
      seedDocuments(services.assets, physicsMaterialKind, new Map([[ICE, ice]]));
      saves.on(physicsMaterialKind, save);
      const box = cube();
      const collider = componentOf(box, 'collider');
      collider.materialId = ICE;
      services.documents.load(sceneWith([box]));
      play();

      const linked = assertDefined(linkedAsset(registries, services.play, collider, ['material', 'friction']), 'the link');
      services.play.tuneLinkedAsset(linked.kind, linked.assetId, linked.path, 0);

      expect(save).not.toHaveBeenCalled();
      const effective = effectiveComponent(registries, services.play, box.entity.id, collider);
      expect(effective.type === 'collider' && effective.material.friction).toBe(0);
      expect(services.play.tunedAssetValues('physicsMaterial', ICE)).toEqual({ ...ice, friction: 0 });
      stop();
      expect(services.play.tunedAssetValues('physicsMaterial', ICE)).toBe(ice);
    });

    it('is offered back in one toast, and nothing is offered when nothing was tuned', () => {
      const box = cube();
      services.documents.load(sceneWith([box]));
      play();
      stop();
      services.play.offerTuning(() => keepTunedValues(registries, services));
      expect(toasts()).toEqual([]);

      play();
      services.play.tuneComponentField(box.entity.id, componentOf(box, 'rigidbody'), ['mass'], 5);
      stop();
      services.play.offerTuning(() => keepTunedValues(registries, services));

      expect(toasts()).toHaveLength(1);
      expect(toast()).toMatchObject({
        kind: 'info',
        title: 'Keep the values tuned during Play?',
        description: 'Tuned on 1 entity. Edit ▸ Keep Tuned Values keeps them until the next Play.',
      });
      expect(toast().actions?.map(({ label }) => label)).toEqual(['Keep']);

      services.play.dropTuning();
      expect(toasts()).toEqual([]);
      expect(services.play.hasTuning()).toBe(false);
    });

    it('is kept as one undo step, an instance’s field as its override and a physics material’s file included', async () => {
      const ice = { ...createPhysicsMaterial(), friction: 0.05 };
      // Into the table, as the service's own write does.
      const save = vi.fn(async (assetId: AssetId, material: PhysicsMaterialDef) => {
        seedDocuments(services.assets, physicsMaterialKind, new Map([[assetId, material]]));
      });
      const inside = createMeshEntity('sphere');
      inside.components.push({ ...colliderType.create(), shape: createColliderShape('sphere') });
      const BALL = fixedId('asset', 'ball');
      // Filed under its own id, as the main process reads a prefab.
      seedDocuments(services.assets, prefabKind, new Map([[BALL, { ...prefabWith('Ball', [inside], inside.entity.id), id: BALL }]]));
      seedDocuments(services.assets, physicsMaterialKind, new Map([[ICE, ice]]));
      saves.on(physicsMaterialKind, save);
      const box = cube();
      componentOf(box, 'collider').materialId = ICE;
      const instance = createEntity('Ball', [createPrefabInstance(BALL)]);
      instance.entity.transform.position = [3, 0, 0];
      services.documents.load(sceneWith([box, instance]));
      const ballEntity = instancedId(instance.entity.id, inside.entity.id);
      const ball = componentOf(inside, 'collider');
      play();

      services.play.tuneComponentField(box.entity.id, componentOf(box, 'rigidbody'), ['mass'], 5);
      // A kind, then a measure of it: one field, written whole.
      services.play.tuneComponentField(ballEntity, ball, ['shape'], createColliderShape('capsule'));
      services.play.tuneComponentField(ballEntity, ball, ['shape', 'radius'], 0.8);
      services.play.tuneLinkedAsset('physicsMaterial', ICE, ['friction'], 0);
      // Refused while the game runs: the lock holds the document.
      keepTunedValues(registries, services);
      expect(selectUndoLabel(services.documents.store.getState())).not.toBe('Keep tuned values');
      stop();
      services.play.offerTuning(() => keepTunedValues(registries, services));
      expect(toast().description).toBe(
        'Tuned on 2 entities and 1 asset. Edit ▸ Keep Tuned Values keeps them until the next Play.',
      );
      keepTunedValues(registries, services);
      await settle();

      const mass = () => findComponent(services.documents.content(), box.entity.id, 'rigidbody')?.mass;
      const override = () =>
        findComponent(services.documents.content(), instance.entity.id, 'prefabInstance')?.overrides[inside.entity.id]?.components?.[ball.id];
      const shape = () => {
        const collider = findComponentById(services.documents.expanded().scene, ballEntity, ball.id);
        return collider?.type === 'collider' ? collider.shape : null;
      };
      expect(mass()).toBe(5);
      expect(override()).toBeDefined();
      expect(shape()).toEqual({ ...createColliderShape('capsule'), radius: 0.8 });
      expect(save).toHaveBeenLastCalledWith(ICE, { ...ice, friction: 0 });
      expect(selectUndoLabel(services.documents.store.getState())).toBe('Keep tuned values');
      // Kept, it is dropped, and its offer with it.
      expect(services.play.hasTuning()).toBe(false);
      expect(toasts()).toEqual([]);

      services.documents.undo();
      await settle();
      expect(mass()).toBe(1);
      expect(override()).toBeUndefined();
      expect(shape()).toEqual(createColliderShape('sphere'));
      expect(save).toHaveBeenLastCalledWith(ICE, ice);

      services.documents.redo();
      await settle();
      expect(mass()).toBe(5);
      expect(shape()).toEqual({ ...createColliderShape('capsule'), radius: 0.8 });
      expect(save).toHaveBeenLastCalledWith(ICE, { ...ice, friction: 0 });
    });

    it('moves the revision the Inspector reads at every tune and every drop', () => {
      const box = cube();
      services.documents.load(sceneWith([box]));
      const revision = () => services.play.store.getState().tuningRevision;
      const before = revision();

      services.play.tuneComponentField(box.entity.id, componentOf(box, 'rigidbody'), ['mass'], 5);
      expect(revision()).toBe(before + 1);
      services.play.dropTuning();
      expect(revision()).toBe(before + 2);
    });
  });
});

describe('the rows that tune', () => {
  it('are every row of the Rigid Body’s, the Collider’s and the Joint’s panes, read from their fields, and no other type’s', () => {
    const services = testServices({ registries });
    const byType = registries.components.values().map((definition) => {
      const rows = paneEntriesFor(registries, services, definition.create()).entries.flatMap((entry) => ('path' in entry ? [entry] : []));
      return { type: definition.id, rows: rows.length, tunable: rows.filter((row) => row.tunable === true).length };
    });

    expect(byType.filter(({ tunable }) => tunable > 0).map(({ type }) => type).sort()).toEqual(['collider', 'joint', 'rigidbody']);
    for (const { type, rows, tunable } of byType) {
      if (tunable > 0) expect({ type, tunable }).toEqual({ type, tunable: rows });
    }
  });
});
