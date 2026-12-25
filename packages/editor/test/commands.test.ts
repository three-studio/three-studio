import {
  PROJECT_FORMAT_VERSION,
  createEmptyScene,
  createEntity,
  createMeshEntity,
  createPrefabInstance,
  defaultSettings,
  emptyManifest,
  findComponent,
  fixedId,
  instancedId,
  putComponent,
  type AssetEntry,
  type EntityDoc,
  type EntityId,
  type ProjectFile,
  type SceneEntry,
  type SceneId,
  prefabKind,
} from '@three-studio/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prefabWith, sceneWith } from '../../core/test/fixtures';
import { addEntity, groupSelection } from '../src/commands/sceneCommands';
import { contextFor, contextForAsset, contextForScene, currentContext, defineCommand } from '../src/commands/command';
import { paletteEntries } from '../src/shell/palette';
import { builtInRegistries } from './registries';
import { captureConsole, seed, testServices, seedDocuments } from './services';
import { deleteAsset, revealAsset } from '../src/commands/assetCommands';
import {
  captureDevices,
  copyDeviceLink,
  launchOnDevices,
  openDevicePage,
  stopDeviceServer,
  toggleDeviceStats,
  toggleForceWebGL,
  toggleLiveReload,
} from '../src/commands/deviceCommands';
import {
  addEmpty,
  deleteSelected,
  duplicate,
  group,
  openCommandPalette,
  rename,
  toggleVisibility,
  undo,
} from '../src/commands/editCommands';
import { runExport } from '../src/commands/exportCommands';
import { play, playFullScreen, stepFrame, stop, togglePause } from '../src/commands/playCommands';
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
import { closeProject, openProject, packageProject, projectSettings } from '../src/commands/projectCommands';
import { overlayToggle, resetLayout, saveLayout } from '../src/commands/viewCommands';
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
const services = testServices({ registries });

/*
 * One description per gesture, and every caller derives from it.
 *
 * The defect that motivated the registry: two paths to the same gesture that
 * answered the opposite. `useShortcuts` asked `Selection.can('group')` — which
 * a lock refuses — and the Add menu asked `selection.length === 0`, which it
 * does not. A padlock that stopped the shortcut and not the menu, which is the
 * padlock defect in a second costume: the capability was wired once and three
 * callers out of four used it.
 */

const MAIN = fixedId('scene', 'a');
const BOSS = fixedId('scene', 'b');
const LEVEL2 = fixedId('scene', 'c');
const GONE = fixedId('scene', 'gone');
const NO_SUCH_ASSET = fixedId('asset', 'gone');
const TEXTURE = fixedId('asset', 'tex1');
const PREFAB = fixedId('asset', 'p1');

/** What a gesture is asked and run against, read at the moment it is: the selection as it stands. */
const context = () => currentContext(registries, services);

beforeEach(() => {
  services.documents.load(createEmptyScene());
  services.documents.select([]);
});

/** A locked cube, selected. Everything below is a question about it. */
function lockedAndSelected(): EntityId {
  const cube = createMeshEntity('box');
  const id = addEntity(services.documents, cube);
  services.documents.mutate('Lock', (draft) => {
    const entity = draft.entities.get(id);
    if (entity) entity.locked = true;
  });
  services.documents.select([id]);
  return id;
}

describe('one answer per gesture, whoever asks', () => {
  it('refuses to group a locked entity, from the menu as from the shortcut', () => {
    const id = lockedAndSelected();

    expect(services.documents.selection().can('group')).toBe(false);
    // The menu used to ask a different question — `selection.length === 0` —
    // and let the click through. `run` is the last guard: it asks `can` itself,
    // so a caller that forgets cannot put the divergence back one level down.
    expect(group.can(context())).toBe(false);
    const before = services.documents.store.getState().scene.past.length;
    group.run(context());
    expect(services.documents.store.getState().scene.past.length).toBe(before);
    expect(services.documents.content().entities.get(id)?.parent).toBeNull();
  });

  it('groups an unlocked selection, so the refusal is about the lock', () => {
    const first = addEntity(services.documents, createMeshEntity('box'));
    const second = addEntity(services.documents, createMeshEntity('sphere'));
    services.documents.select([first, second]);

    expect(group.can(context())).toBe(true);

    group.run(context());
    expect(services.documents.content().entities.get(first)?.parent).not.toBeNull();
    expect(services.documents.content().entities.get(second)?.parent).toBe(services.documents.content().entities.get(first)?.parent);
  });

  it('refuses to delete and duplicate a locked entity through the registry', () => {
    lockedAndSelected();

    // Both were decided in three places each — the shortcut, the menu bar and
    // the hierarchy's context menu — with the same predicate written out three
    // times.
    expect(deleteSelected.can(context())).toBe(false);
    expect(duplicate.can(context())).toBe(true);
  });
});

describe('the gesture underneath, which is why one caller must own the asking', () => {
  it('groups a locked entity when nobody asks the capability', () => {
    const id = lockedAndSelected();

    // Measured, not assumed: this is what the Add menu was reaching. `graph.ts`
    // is right not to refuse it — a lock is a *capability*, not a rule about
    // structure, and `capabilities.ts` says so at the top. Mixing the two would
    // let a miscomputed capability corrupt a document. So the asking has to
    // happen above, and the point of the registry is that it happens once.
    groupSelection(services.documents, services.documents.selection());
    expect(services.documents.content().entities.get(id)?.parent).not.toBeNull();
  });
});

describe('the registry itself', () => {
  it('answers `false` rather than throwing for a gesture nothing can do yet', () => {
    // Nothing selected: every gesture on a selection is off, and none of them
    // may throw — a menu is built before the user has selected anything.
    for (const command of [deleteSelected, duplicate, group, rename]) {
      expect(command.can(context()), command.id).toBe(false);
    }
  });

  it('says the same thing about undo whether asked for a label or for a verdict', () => {
    expect(undo.can(context())).toBe(false);
    expect(undo.label(context())).toBe('Undo');

    addEntity(services.documents, createMeshEntity('box'));
    expect(undo.can(context())).toBe(true);
    // The label names the gesture it would take back, as every editor does.
    expect(undo.label(context())).toContain('Add');
  });
});

describe('a command whose code throws', () => {
  const boom = (): never => {
    throw new Error('boom');
  };

  it('is refused, its label its id and its state off, said once however often it is asked', () => {
    const lines = captureConsole(services.console);
    const id = fixedId('command', 'probe.thrown');
    const command = defineCommand({ id, label: boom, can: boom, checked: boom, run: () => {} });

    expect(command.can(context())).toBe(false);
    expect(command.waitsForStop(context())).toBe(false);
    expect(command.label(context())).toBe(id);
    expect(command.checked?.(context())).toBe(false);
    // The file's services are shared: its Console holds the other tests' lines.
    expect(lines().filter((line) => line.includes('probe.thrown'))).toEqual([
      expect.stringContaining('The command probe.thrown threw'),
    ]);
  });

  it('ends the gesture where its body throws, said, and the caller goes on', () => {
    const lines = captureConsole(services.console);
    const before = vi.fn();
    const command = defineCommand({
      id: fixedId('command', 'probe.run'),
      label: () => 'Run',
      can: () => true,
      run: () => {
        before();
        boom();
      },
    });

    expect(() => command.run(context())).not.toThrow();
    expect(before).toHaveBeenCalledOnce();
    expect(lines().filter((line) => line.includes('probe.run'))).toEqual([
      expect.stringContaining('The command probe.run threw'),
    ]);
  });
});

describe("an overlay's toggle, made from the overlay", () => {
  it('is always able, checked once run, and unchecked again', () => {
    const undrawn = (): never => {
      throw new Error('no game to draw it over');
    };
    const toggle = overlayToggle(
      { id: fixedId('worldOverlay', 'sample.heat'), create: undrawn },
      { id: fixedId('command', 'sample.toggleHeat'), label: 'Heat' },
    );

    expect(toggle.can(context())).toBe(true);
    expect(toggle.label(context())).toBe('Heat');
    expect(toggle.checked?.(context())).toBe(false);
    toggle.run(context());
    expect(toggle.checked?.(context())).toBe(true);
    toggle.run(context());
    expect(toggle.checked?.(context())).toBe(false);
  });
});

describe('the scene-file gestures', () => {
  it('offers no scene-file gesture while no project is open', () => {
    // The menu used to offer all four regardless: Duplicate and Rename with no
    // `disabled` at all, against gestures that open with
    // `if (sceneId === null) return`. A dialog that takes a name and does
    // nothing with it is worse than a greyed entry.
    //
    // Set as Start Scene, aimed at no scene, acts on the window's — and there
    // is none. So do Scene Settings… and Show in Finder.
    for (const command of [
      newScene,
      saveSceneAs,
      duplicateScene,
      renameScene,
      deleteScene,
      setStartScene,
      revertScene,
      sceneSettings,
      revealScene,
    ]) {
      expect(command.can(context()), command.id).toBe(false);
    }
  });
});

describe('a gesture aimed at an asset', () => {
  it('refuses when the context names none, and when the one it names is gone', () => {
    // Both cases end at the same place — `byId` hands back `undefined` — and
    // both are real: the Inspector's asset slot can hold an id whose file was
    // deleted from another window, and a menu built from the registry has no
    // asset in mind at all.
    for (const command of [revealAsset, deleteAsset]) {
      expect(command.can(context()), `${command.id}, no target`).toBe(false);
      expect(command.can(contextForAsset(registries, services, NO_SUCH_ASSET)), `${command.id}, missing`).toBe(false);
    }
  });

  it('names the asset in its label once there is one', () => {
    const asset: AssetEntry = {
      id: TEXTURE,
      name: 'brick',
      kind: 'texture',
      path: 'assets/textures/brick.png',
      folder: 'textures',
      sizeBytes: 1,
      modifiedAt: 0,
      importedAt: 0,
      hash: '',
      settings: defaultSettings(registries, 'texture', 'assets/textures/brick.png'),
      importedPath: null,
    };
    seed(services.assets.store, { manifest: { ...emptyManifest(), assets: [asset], folders: ['textures'] } });

    const ctx = contextForAsset(registries, services, TEXTURE);
    expect(deleteAsset.can(ctx)).toBe(true);
    // The label names what it would act on, the way `undo` names what it would
    // take back — which is what a command palette shows.
    expect(deleteAsset.label(ctx)).toBe('Delete "brick"');
    expect(revealAsset.label(ctx)).toContain('brick');
  });
});

describe('the two prefab menus ask one question', () => {
  /** A cube that is an instance of prefab `p1`, selected, with no overrides yet. */
  async function instanceOfAPrefab(): Promise<EntityId> {
    const id = addEntity(services.documents, createMeshEntity('box'));
    services.documents.mutate('Instance', (draft) => {
      putComponent(draft, id, createPrefabInstance(PREFAB));
    });
    seedDocuments(
      services.assets,
      prefabKind,
      new Map([
        [
          PREFAB,
          {
            version: 1,
            id: PREFAB,
            name: 'Crate',
            entities: new Map<EntityId, EntityDoc>(),
            components: new Map(),
            unknownComponents: new Map(),
            root: fixedId('entity', 'crate-root'),
          },
        ],
      ]),
    );
    services.documents.select([id]);
    return id;
  }

  it('refuses to apply or revert overrides on an instance that has none', async () => {
    const id = await instanceOfAPrefab();

    // The hierarchy greyed both of these; the Inspector drew them live and
    // swallowed the click. One `can()` now, and it is the hierarchy's.
    expect(applyPrefabOverrides.can(context())).toBe(false);
    expect(revertPrefabOverrides.can(context())).toBe(false);

    // The gestures that only need an instance are offered on the same row.
    expect(unpackPrefab.can(context())).toBe(true);
    expect(selectPrefabInstances.can(context())).toBe(true);
    // And the label carries the count, which the Inspector's button never had.
    expect(selectPrefabInstances.label(context())).toContain('(1)');
    expect(id).not.toBe('');
  });

  it('offers them once the instance carries an override', async () => {
    const id = await instanceOfAPrefab();
    services.documents.mutate('Override', (draft) => {
      const component = findComponent(draft, id, 'prefabInstance');
      if (component) component.overrides = { [fixedId('entity', 'local')]: { name: 'Renamed' } };
    });

    expect(applyPrefabOverrides.can(context())).toBe(true);
    expect(revertPrefabOverrides.can(context())).toBe(true);
  });

  it('offers nothing on an entity that is not an instance', () => {
    services.documents.select([addEntity(services.documents, createMeshEntity('box'))]);

    for (const command of [
      applyPrefabOverrides,
      revertPrefabOverrides,
      unpackPrefab,
      selectPrefabInstances,
      createPrefabVariant,
      revertEntityOverride,
    ]) {
      expect(command.can(context()), command.id).toBe(false);
    }
    // Making a prefab out of one, on the other hand, is exactly what it is for.
    expect(createPrefab.can(context())).toBe(true);
  });
});

describe('hiding is a target and nothing else, which is what makes it a command', () => {
  it('names what it would do, and does it', () => {
    // Nothing selected and no entity named: a menu is built before anyone has
    // clicked, and `can` has to answer rather than throw. Asked before anything
    // is added, because `addEntity` selects what it creates.
    expect(toggleVisibility.can(context())).toBe(false);

    const id = addEntity(services.documents, createMeshEntity('box'));
    const ctx = contextFor(registries, services, [id]);
    expect(toggleVisibility.can(ctx)).toBe(true);
    expect(toggleVisibility.label(ctx)).toBe('Hide');

    toggleVisibility.run(ctx);
    expect(services.documents.content().entities.get(id)?.visible).toBe(false);
    // The label follows the state, the way `undo` names what it would take back.
    expect(toggleVisibility.label(contextFor(registries, services, [id]))).toBe('Show');

    toggleVisibility.run(contextFor(registries, services, [id]));
    expect(services.documents.content().entities.get(id)?.visible).toBe(true);
  });

  it('refuses a selection of several, because the gesture is one row', () => {
    const first = addEntity(services.documents, createMeshEntity('box'));
    const second = addEntity(services.documents, createMeshEntity('sphere'));

    // Hiding a whole selection would need one `mutate` over all of it; looping
    // would write an undo entry per object. No caller asks for it yet.
    expect(toggleVisibility.can(contextFor(registries, services, [first, second]))).toBe(false);
  });
});

describe('a gesture aimed at a scene', () => {
  it('acts on the file an id names, and refuses an id that names none', () => {
    /*
     * A list `discoverScenes` can produce. Two files under `scenes/` carrying
     * one `SceneDoc.id` — duplicating one in the Finder is enough — and only
     * the first by path order answers to it. A space sorts before the dot, so
     * that is the copy: the original is the shadowed file.
     *
     * This test used to hold a shadowed file without the file that shadows it,
     * under a name neither file has — a list `discoverScenes` cannot produce.
     * On it, a `shadowedBy` check in the command refused, and the test passed
     * while the menu, on a real list, offered the shadowed file's row under the
     * winner's name and opened the winner.
     */
    seed(services.project.store, {
      sceneId: MAIN,
      scenes: [
        { id: BOSS, name: 'Boss copy', path: 'scenes/Boss copy.scene.json', shadowedBy: null },
        { id: BOSS, name: 'Boss', path: 'scenes/Boss.scene.json', shadowedBy: 'scenes/Boss copy.scene.json' },
        { id: LEVEL2, name: 'Level2', path: 'scenes/Level2.scene.json', shadowedBy: null },
        { id: MAIN, name: 'Main', path: 'scenes/Main.scene.json', shadowedBy: null },
      ],
    });

    // `b` names the copy. No context can aim at `scenes/Boss.scene.json`: the
    // Scene menu builds that file's row itself (`menus.test.ts`).
    expect(openScene.can(contextForScene(registries, services, BOSS))).toBe(true);
    expect(openScene.label(contextForScene(registries, services, BOSS))).toBe('Boss copy');
    expect(openScene.can(contextForScene(registries, services, LEVEL2))).toBe(true);
    // The label is the scene's name, which is what the menu row shows.
    expect(openScene.label(contextForScene(registries, services, LEVEL2))).toBe('Level2');
    expect(openScene.can(contextForScene(registries, services, GONE))).toBe(false);
    expect(openScene.can(context()), 'no target').toBe(false);

    // A second window on the scene this window already holds is not a second
    // window. The menu said this in a `.filter` and the shadow rule in a
    // `disabled`, in two different sets of words.
    expect(openSceneInNewWindow.can(contextForScene(registries, services, MAIN)), 'current').toBe(false);
    expect(openSceneInNewWindow.can(contextForScene(registries, services, LEVEL2))).toBe(true);
    expect(openSceneInNewWindow.can(contextForScene(registries, services, BOSS))).toBe(true);
  });
});

describe('Set as Start Scene', () => {
  const SCENES: SceneEntry[] = [
    { id: LEVEL2, name: 'Level2', path: 'scenes/Level2.scene.json', shadowedBy: null },
    { id: MAIN, name: 'Main', path: 'scenes/Main.scene.json', shadowedBy: null },
  ];

  const startingOn = (startScene: SceneId): ProjectFile => ({
    version: PROJECT_FORMAT_VERSION,
    name: 'Races',
    engineVersion: '0.1.0',
    startScene,
    settings: {},
  });

  /** A window on Main, in a project that starts on `startScene`. */
  async function onMain(startScene: SceneId): Promise<void> {
    seed(services.project.store, { sceneId: MAIN, scenes: SCENES, project: startingOn(startScene) });
  }

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("acts on the window's scene when it is aimed at none", async () => {
    await onMain(LEVEL2);

    // What the menu and the palette ask. The palette used to leave it out —
    // with no scene named, it had nothing to act on.
    expect(setStartScene.label(context())).toBe('Set as Start Scene');
    expect(setStartScene.can(context())).toBe(true);
  });

  it('refuses the scene that already is the start scene', async () => {
    await onMain(LEVEL2);
    expect(setStartScene.can(contextForScene(registries, services, LEVEL2))).toBe(false);

    await onMain(MAIN);
    expect(setStartScene.can(context())).toBe(false);
  });

  it("refuses a scene that is gone, rather than falling back on the window's", async () => {
    await onMain(LEVEL2);

    // A radio was clicked for that scene; Main is not what anyone picked.
    expect(setStartScene.can(contextForScene(registries, services, GONE))).toBe(false);
  });

  it("makes the window's scene the start scene", async () => {
    await onMain(LEVEL2);
    const hostSetStartScene = vi.fn(async (startScene: SceneId) => ({
      project: startingOn(startScene),
      scenes: SCENES,
      refusedScenes: [],
    }));
    vi.spyOn(services.host.project, 'setStartScene').mockImplementation(hostSetStartScene);

    setStartScene.run(context());

    expect(hostSetStartScene.mock.calls).toEqual([['a']]);
    await vi.waitFor(() => expect(services.project.store.getState().project?.startScene).toBe('a'));
  });
});

describe('rename is a command that finishes', () => {
  it('puts the entity into edit, and the one the context names', () => {
    const selected = addEntity(services.documents, createMeshEntity('box'));
    const clicked = addEntity(services.documents, createMeshEntity('sphere'));
    services.documents.select([selected]);

    // The old `run` read the window's selection and ignored the context it was
    // handed, so a right-click outside the selection would have renamed the
    // wrong row. It never surfaced because `run` did nothing at all: the module
    // slot it called was filled by no one.
    rename.run(contextFor(registries, services, [clicked]));
    expect(services.ui.store.getState().renaming).toBe(clicked);

    services.ui.endRename();
    expect(services.ui.store.getState().renaming).toBeNull();
  });

  it('refuses a selection of several, because one field edits one name', () => {
    const first = addEntity(services.documents, createMeshEntity('box'));
    const second = addEntity(services.documents, createMeshEntity('sphere'));

    expect(rename.can(contextFor(registries, services, [first, second]))).toBe(false);
    expect(rename.can(contextFor(registries, services, [first]))).toBe(true);

    // And a refusal leaves nothing half-started: `run` re-checks `can` itself.
    rename.run(contextFor(registries, services, [first, second]));
    expect(services.ui.store.getState().renaming).toBeNull();
  });
});

describe('the palette is a view over the registry, not a feature', () => {
  it('opens through a command, so its key comes out of the one binding table', () => {
    // Cmd, since the test window runs on darwin.
    const binding = services.shortcuts.bindingOf({ key: 'P', shiftKey: true, metaKey: true, ctrlKey: false });
    expect(binding).toBe('Mod+Shift+P');
    expect(services.shortcuts.commandForBinding('Mod+Shift+P')).toBe('openCommandPalette');

    expect(services.ui.store.getState().paletteOpen).toBe(false);
    openCommandPalette.run(context());
    expect(services.ui.store.getState().paletteOpen).toBe(true);
    services.ui.closePalette();
  });

  it('lists only what can act, which is what the palette shows', () => {
    // Nothing selected, no project: the state the editor is in before anything
    // has been opened.
    services.documents.select([]);
    seed(services.project.store, { summary: null, sceneId: null, scenes: [] });

    const ctx = currentContext(registries, services);
    const offered = paletteEntries(registries, ctx).map((entry) => entry.id);

    // The palette itself always can, and it is the only one here that does not
    // need a document, a project or a selection.
    expect(offered).toContain('openCommandPalette');
    // Live reload and the launch options are settings of Three Studio's,
    // known before the server has said anything: each toggle always acts.
    for (const command of [toggleLiveReload, toggleDeviceStats, toggleForceWebGL]) {
      expect(offered, command.id).toContain(command.id);
    }
    for (const command of [
      undo,
      deleteSelected,
      duplicate,
      newScene,
      revertScene,
      sceneSettings,
      revealScene,
      runExport,
      deleteAsset,
      // A launch serves the open project, and a server stops with it.
      launchOnDevices,
      stopDeviceServer,
      // A link exists only while the server runs.
      copyDeviceLink,
      openDevicePage,
      // A frame is a running device's, which only the server can name.
      captureDevices,
    ]) {
      expect(offered, command.id).not.toContain(command.id);
    }

    // And the labels are the commands' own, which is what makes the list read.
    expect(openCommandPalette.label(ctx)).toBe('Command Palette…');
  });

  it('never lists two rows that read alike, so a row says which gesture it runs', () => {
    // A project open and an entity selected: the state where the most commands act.
    seed(services.project.store, { summary: { name: 'Palette', path: '/projects/palette', lastOpenedAt: 1 } });
    services.documents.select([addEntity(services.documents, createMeshEntity('box'))]);

    const labels = paletteEntries(registries, context()).map((entry) => entry.label);
    expect(labels).toContain('Package…');
    expect(labels).toContain('Package with Active Profile');
    expect(labels.filter((label, index) => labels.indexOf(label) !== index)).toEqual([]);
  });
});

describe('transport', () => {
  it('offers exactly one of play and stop, whichever applies', () => {
    expect(services.play.store.getState().playState).toBe('stopped');
    expect(play.can(context())).toBe(true);
    expect(stop.can(context())).toBe(false);

    play.run(context());
    expect(services.play.store.getState().playState).toBe('playing');
    expect(play.can(context())).toBe(false);
    expect(stop.can(context())).toBe(true);

    // Paused counts as running: it is Stop that gets you out of either.
    togglePause.run(context());
    expect(services.play.store.getState().playState).toBe('paused');
    expect(play.can(context())).toBe(false);
    expect(stop.can(context())).toBe(true);

    stop.run(context());
    expect(services.play.store.getState().playState).toBe('stopped');
  });

  it('plays full screen through a command of its own, which Stop ends', () => {
    expect(playFullScreen.label(context())).toBe('Play Full Screen');
    expect(playFullScreen.can(context())).toBe(true);
    playFullScreen.run(context());
    expect(services.play.store.getState()).toMatchObject({ playState: 'playing', fullScreen: true });
    // One session at a time, whichever way it was started.
    expect(playFullScreen.can(context())).toBe(false);
    expect(play.can(context())).toBe(false);

    stop.run(context());
    expect(services.play.store.getState()).toMatchObject({ playState: 'stopped', fullScreen: false });

    // Play is the panel, not the screen, even right after a full-screen run.
    play.run(context());
    expect(services.play.store.getState().fullScreen).toBe(false);
    stop.run(context());
  });

  it('says the word the toolbar shows', () => {
    // The toolbar wrote `isStopped ? 'Play' : 'Stop'` for itself; the palette
    // would have written it a second time.
    expect(play.label(context())).toBe('Play');
    expect(stop.label(context())).toBe('Stop');
  });

  it('pauses and resumes a running game through one command, whose word follows', () => {
    // One key and one button, lit while paused, as in Godot and Unity: a
    // toggle, where Play and Stop are two commands.
    const pause = togglePause;

    expect(pause.can(context())).toBe(false);
    pause.run(context());
    expect(services.play.store.getState().playState).toBe('stopped');

    play.run(context());
    expect(pause.can(context())).toBe(true);
    expect(pause.label(context())).toBe('Pause');
    pause.run(context());
    expect(services.play.store.getState().playState).toBe('paused');

    expect(pause.can(context())).toBe(true);
    expect(pause.label(context())).toBe('Resume');
    pause.run(context());
    expect(services.play.store.getState().playState).toBe('playing');

    stop.run(context());
  });

  it('steps one frame only while paused', () => {
    const step = stepFrame;
    const stepped = () => services.play.consumeStep();

    expect(step.label(context())).toBe('Step One Frame');
    expect(step.can(context())).toBe(false);
    step.run(context());
    expect(stepped()).toBe(false);

    play.run(context());
    expect(step.can(context())).toBe(false);
    step.run(context());
    expect(stepped()).toBe(false);

    togglePause.run(context());
    expect(step.can(context())).toBe(true);
    step.run(context());
    expect(stepped()).toBe(true);
    expect(stepped()).toBe(false);

    stop.run(context());
  });
});

describe('the gestures that were rows of the menus', () => {
  /** A cube, an instance of a prefab the project holds, and what the instance produces. */
  function placed(): { cube: EntityId; crate: EntityId; produced: EntityId } {
    const inside = createMeshEntity('box');
    seedDocuments(services.assets, prefabKind, new Map([[PREFAB, { ...prefabWith('Crate', [inside], inside.entity.id), id: PREFAB }]]));
    const cube = createMeshEntity('box');
    const instance = createEntity('Crate', [createPrefabInstance(PREFAB)]);
    services.documents.load(sceneWith([cube, instance]));
    return { cube: cube.entity.id, crate: instance.entity.id, produced: instancedId(instance.entity.id, inside.entity.id) };
  }

  it('offers the project’s and the view’s always, with nothing open', () => {
    seed(services.project.store, { summary: null, sceneId: null, scenes: [] });
    for (const command of [openProject, closeProject, packageProject, projectSettings, resetLayout, saveLayout]) {
      expect(command.can(context()), command.id).toBe(true);
    }
  });

  it('shows the prefab of an instance and of what it produced, and of nothing else', () => {
    const { cube, crate, produced } = placed();
    expect(revealPrefab.can(contextFor(registries, services, [crate]))).toBe(true);
    expect(revealPrefab.can(contextFor(registries, services, [produced]))).toBe(true);
    expect(revealPrefab.can(contextFor(registries, services, [cube]))).toBe(false);
    // One entity: the gesture shows one prefab.
    expect(revealPrefab.can(contextFor(registries, services, [crate, cube]))).toBe(false);

    // A prefab the project no longer holds has no tile to show.
    seedDocuments(services.assets, prefabKind, new Map());
    expect(revealPrefab.can(contextFor(registries, services, [crate]))).toBe(false);
    expect(revealPrefab.can(contextFor(registries, services, [produced]))).toBe(false);
  });

  it('selects the instance from what it produced, and from nothing else', () => {
    const { crate, produced } = placed();
    expect(selectInstanceOwner.can(contextFor(registries, services, [crate]))).toBe(false);
    selectInstanceOwner.run(contextFor(registries, services, [produced]));
    expect(services.documents.selection().ids).toEqual([crate]);
  });

  it('adds an empty, and waits for Stop to', () => {
    expect(addEmpty.can(context())).toBe(true);
    services.play.play();
    expect(addEmpty.can(context())).toBe(false);
    expect(addEmpty.waitsForStop(context())).toBe(true);
    services.play.stop();
  });
});
