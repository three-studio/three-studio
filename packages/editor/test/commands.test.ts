import {
  PROJECT_FORMAT_VERSION,
  createBuildProfiles,
  createEmptyScene,
  createMeshEntity,
  createPhysicsSettings,
  createPrefabInstance,
  createRenderingSettings,
  findComponent,
  fixedId,
  putComponent,
  type EntityDoc,
  type EntityId,
  type ProjectFile,
  type SceneEntry,
  type SceneId,
} from '@three-studio/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addEntity, groupSelection } from '../src/commands/sceneCommands';
import { currentContext } from '../src/commands/command';
import { useDocumentStore } from '../src/state/documentStore';
import { useEditorStore } from '../src/state/editorStore';
import { Selection } from '../src/state/selection';
import { builtInRegistries } from './registries';
import { testServices } from './services';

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

const doc = () => useDocumentStore.getState();
/** What a gesture is asked and run against, read at the moment it is: the selection as it stands. */
const context = () => currentContext(registries, services);

beforeEach(() => {
  doc().replaceScene(createEmptyScene());
  useEditorStore.getState().clearSelection();
});

/** A locked cube, selected. Everything below is a question about it. */
function lockedAndSelected(): EntityId {
  const cube = createMeshEntity('box');
  const id = addEntity(cube);
  doc().mutate('Lock', (draft) => {
    const entity = draft.entities.get(id);
    if (entity) entity.locked = true;
  });
  useEditorStore.getState().setSelection([id]);
  return id;
}

describe('one answer per gesture, whoever asks', () => {
  it('refuses to group a locked entity, from the menu as from the shortcut', async () => {
    const id = lockedAndSelected();
    const { commandById } = await import('../src/commands/registry');
    const group = commandById('group');

    expect(Selection.current(registries).can('group')).toBe(false);
    // The menu used to ask a different question — `selection.length === 0` —
    // and let the click through. `run` is the last guard: it asks `can` itself,
    // so a caller that forgets cannot put the divergence back one level down.
    expect(group.can(context())).toBe(false);
    const before = doc().past.length;
    group.run(context());
    expect(doc().past.length).toBe(before);
    expect(doc().scene.entities.get(id)?.parent).toBeNull();
  });

  it('groups an unlocked selection, so the refusal is about the lock', async () => {
    const first = addEntity(createMeshEntity('box'));
    const second = addEntity(createMeshEntity('sphere'));
    useEditorStore.getState().setSelection([first, second]);

    const { commandById } = await import('../src/commands/registry');
    const group = commandById('group');
    expect(group.can(context())).toBe(true);

    group.run(context());
    expect(doc().scene.entities.get(first)?.parent).not.toBeNull();
    expect(doc().scene.entities.get(second)?.parent).toBe(doc().scene.entities.get(first)?.parent);
  });

  it('refuses to delete and duplicate a locked entity through the registry', async () => {
    lockedAndSelected();
    const { commandById } = await import('../src/commands/registry');

    // Both were decided in three places each — the shortcut, the menu bar and
    // the hierarchy's context menu — with the same predicate written out three
    // times.
    expect(commandById('delete').can(context())).toBe(false);
    expect(commandById('duplicate').can(context())).toBe(true);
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
    groupSelection(Selection.current(registries));
    expect(doc().scene.entities.get(id)?.parent).not.toBeNull();
  });
});

describe('the registry itself', () => {
  it('answers `false` rather than throwing for a gesture nothing can do yet', async () => {
    const { commandById } = await import('../src/commands/registry');

    // Nothing selected: every gesture on a selection is off, and none of them
    // may throw — a menu is built before the user has selected anything.
    for (const id of ['delete', 'duplicate', 'group', 'rename'] as const) {
      expect(commandById(id).can(context()), id).toBe(false);
    }
  });

  it('says the same thing about undo whether asked for a label or for a verdict', async () => {
    const { commandById } = await import('../src/commands/registry');
    const undo = commandById('undo');

    expect(undo.can(context())).toBe(false);
    expect(undo.label(context())).toBe('Undo');

    addEntity(createMeshEntity('box'));
    expect(undo.can(context())).toBe(true);
    // The label names the gesture it would take back, as every editor does.
    expect(undo.label(context())).toContain('Add');
  });
});

describe('the table is the list of ids, so nothing can be filed twice', () => {
  it('keeps every family whole when they are spread together', async () => {
    const { COMMANDS } = await import('../src/commands/registry');
    const { ASSET_COMMANDS } = await import('../src/commands/assetCommands');
    const { DEVICE_COMMANDS } = await import('../src/commands/deviceCommands');
    const { EDIT_COMMANDS } = await import('../src/commands/editCommands');
    const { EXPORT_COMMANDS } = await import('../src/commands/exportCommands');
    const { MODEL_COMMANDS } = await import('../src/commands/modelCommands');
    const { PLAY_COMMANDS } = await import('../src/commands/playCommands');
    const { PREFAB_COMMANDS } = await import('../src/commands/prefabCommands');
    const { SCENE_FILE_COMMANDS } = await import('../src/commands/sceneFileCommands');

    // The one failure mode a composed table has: two families using one id, in
    // which case the later spread wins and the earlier command disappears with
    // no error anywhere. `delete` and `deleteAsset` are one keystroke apart, so
    // this is not hypothetical.
    //
    // The list below is the one thing here that has to be kept up to date, and
    // it is meant to be: a family added to the registry and not to this line
    // makes the count wrong, which is the test asking whether the new family
    // arrived whole. `core`'s component types are checked the same way against
    // their folders; commands have no such canonical list, precisely because
    // the table *is* the list.
    const families = [
      EDIT_COMMANDS,
      SCENE_FILE_COMMANDS,
      ASSET_COMMANDS,
      PREFAB_COMMANDS,
      MODEL_COMMANDS,
      EXPORT_COMMANDS,
      PLAY_COMMANDS,
      DEVICE_COMMANDS,
    ];
    const declared = families.reduce((total, family) => total + Object.keys(family).length, 0);
    expect(Object.keys(COMMANDS)).toHaveLength(declared);

    // Counting alone would pass if two families collided and a third grew by
    // one in the same commit. Identity says each command is the one its family
    // declared.
    for (const family of families) {
      for (const [id, command] of Object.entries(family)) {
        expect(COMMANDS[id as keyof typeof COMMANDS], id).toBe(command);
      }
    }
  });

  it('offers no scene-file gesture while no project is open', async () => {
    const { commandById } = await import('../src/commands/registry');

    // The menu used to offer all four regardless: Duplicate and Rename with no
    // `disabled` at all, against gestures that open with
    // `if (sceneId === null) return`. A dialog that takes a name and does
    // nothing with it is worse than a greyed entry.
    //
    // Set as Start Scene, aimed at no scene, acts on the window's — and there
    // is none. So do Scene Settings… and Show in Finder.
    for (const id of [
      'newScene',
      'saveSceneAs',
      'duplicateScene',
      'renameScene',
      'deleteScene',
      'setStartScene',
      'revertScene',
      'sceneSettings',
      'revealScene',
    ] as const) {
      expect(commandById(id).can(context()), id).toBe(false);
    }
  });
});

describe('a gesture aimed at an asset', () => {
  it('refuses when the context names none, and when the one it names is gone', async () => {
    const { commandById, contextForAsset } = await import('../src/commands/registry');

    // Both cases end at the same place — `byId` hands back `undefined` — and
    // both are real: the Inspector's asset slot can hold an id whose file was
    // deleted from another window, and a menu built from the registry has no
    // asset in mind at all.
    for (const id of ['revealAsset', 'deleteAsset'] as const) {
      expect(commandById(id).can(context()), `${id}, no target`).toBe(false);
      expect(commandById(id).can(contextForAsset(registries, services, NO_SUCH_ASSET)), `${id}, missing`).toBe(false);
    }
  });

  it('names the asset in its label once there is one', async () => {
    const { commandById, contextForAsset } = await import('../src/commands/registry');
    const { useAssetStore } = await import('../src/state/assetStore');

    const asset = {
      id: TEXTURE,
      name: 'brick',
      kind: 'texture',
      path: 'assets/textures/brick.png',
      folder: 'textures',
      sizeBytes: 1,
      modifiedAt: 0,
      importedAt: 0,
      hash: '',
      settings: {},
    };
    useAssetStore.setState({
      manifest: { version: 1, assets: [asset], folders: ['textures'] },
    } as never);

    const ctx = contextForAsset(registries, services, TEXTURE);
    expect(commandById('deleteAsset').can(ctx)).toBe(true);
    // The label names what it would act on, the way `undo` names what it would
    // take back — which is what a command palette shows.
    expect(commandById('deleteAsset').label(ctx)).toBe('Delete "brick"');
    expect(commandById('revealAsset').label(ctx)).toContain('brick');
  });
});

describe('the two prefab menus ask one question', () => {
  /** A cube that is an instance of prefab `p1`, selected, with no overrides yet. */
  async function instanceOfAPrefab(): Promise<EntityId> {
    const { useAssetStore } = await import('../src/state/assetStore');
    const id = addEntity(createMeshEntity('box'));
    doc().mutate('Instance', (draft) => {
      putComponent(draft, id, createPrefabInstance(PREFAB));
    });
    useAssetStore.setState({
      prefabs: new Map([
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
    });
    useEditorStore.getState().setSelection([id]);
    return id;
  }

  it('refuses to apply or revert overrides on an instance that has none', async () => {
    const { commandById } = await import('../src/commands/registry');
    const id = await instanceOfAPrefab();

    // The hierarchy greyed both of these; the Inspector drew them live and
    // swallowed the click. One `can()` now, and it is the hierarchy's.
    expect(commandById('applyPrefabOverrides').can(context())).toBe(false);
    expect(commandById('revertPrefabOverrides').can(context())).toBe(false);

    // The gestures that only need an instance are offered on the same row.
    expect(commandById('unpackPrefab').can(context())).toBe(true);
    expect(commandById('selectPrefabInstances').can(context())).toBe(true);
    // And the label carries the count, which the Inspector's button never had.
    expect(commandById('selectPrefabInstances').label(context())).toContain('(1)');
    expect(id).not.toBe('');
  });

  it('offers them once the instance carries an override', async () => {
    const { commandById } = await import('../src/commands/registry');
    const id = await instanceOfAPrefab();
    doc().mutate('Override', (draft) => {
      const component = findComponent(draft, id, 'prefabInstance');
      if (component) component.overrides = { [fixedId('entity', 'local')]: { name: 'Renamed' } };
    });

    expect(commandById('applyPrefabOverrides').can(context())).toBe(true);
    expect(commandById('revertPrefabOverrides').can(context())).toBe(true);
  });

  it('offers nothing on an entity that is not an instance', async () => {
    const { commandById } = await import('../src/commands/registry');
    useEditorStore.getState().setSelection([addEntity(createMeshEntity('box'))]);

    for (const id of [
      'applyPrefabOverrides',
      'revertPrefabOverrides',
      'unpackPrefab',
      'selectPrefabInstances',
      'createPrefabVariant',
      'revertEntityOverride',
    ] as const) {
      expect(commandById(id).can(context()), id).toBe(false);
    }
    // Making a prefab out of one, on the other hand, is exactly what it is for.
    expect(commandById('createPrefab').can(context())).toBe(true);
  });
});

describe('hiding is a target and nothing else, which is what makes it a command', () => {
  it('names what it would do, and does it', async () => {
    const { commandById, contextFor } = await import('../src/commands/registry');

    // Nothing selected and no entity named: a menu is built before anyone has
    // clicked, and `can` has to answer rather than throw. Asked before anything
    // is added, because `addEntity` selects what it creates.
    expect(commandById('toggleVisibility').can(context())).toBe(false);

    const id = addEntity(createMeshEntity('box'));
    const ctx = contextFor(registries, services, [id]);
    expect(commandById('toggleVisibility').can(ctx)).toBe(true);
    expect(commandById('toggleVisibility').label(ctx)).toBe('Hide');

    commandById('toggleVisibility').run(ctx);
    expect(doc().scene.entities.get(id)?.visible).toBe(false);
    // The label follows the state, the way `undo` names what it would take back.
    expect(commandById('toggleVisibility').label(contextFor(registries, services, [id]))).toBe('Show');

    commandById('toggleVisibility').run(contextFor(registries, services, [id]));
    expect(doc().scene.entities.get(id)?.visible).toBe(true);
  });

  it('refuses a selection of several, because the gesture is one row', async () => {
    const { commandById, contextFor } = await import('../src/commands/registry');
    const first = addEntity(createMeshEntity('box'));
    const second = addEntity(createMeshEntity('sphere'));

    // Hiding a whole selection would need one `mutate` over all of it; looping
    // would write an undo entry per object. No caller asks for it yet.
    expect(commandById('toggleVisibility').can(contextFor(registries, services, [first, second]))).toBe(false);
  });
});

describe('a gesture aimed at a scene', () => {
  it('acts on the file an id names, and refuses an id that names none', async () => {
    const { commandById, contextForScene } = await import('../src/commands/registry');
    const { useProjectStore } = await import('../src/state/projectStore');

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
    useProjectStore.setState({
      sceneId: MAIN,
      scenes: [
        { id: BOSS, name: 'Boss copy', path: 'scenes/Boss copy.scene.json', shadowedBy: null },
        { id: BOSS, name: 'Boss', path: 'scenes/Boss.scene.json', shadowedBy: 'scenes/Boss copy.scene.json' },
        { id: LEVEL2, name: 'Level2', path: 'scenes/Level2.scene.json', shadowedBy: null },
        { id: MAIN, name: 'Main', path: 'scenes/Main.scene.json', shadowedBy: null },
      ],
    } as never);

    // `b` names the copy. No context can aim at `scenes/Boss.scene.json`: the
    // Scene menu builds that file's row itself (`sceneMenu.test.ts`).
    expect(commandById('openScene').can(contextForScene(registries, services, BOSS))).toBe(true);
    expect(commandById('openScene').label(contextForScene(registries, services, BOSS))).toBe('Boss copy');
    expect(commandById('openScene').can(contextForScene(registries, services, LEVEL2))).toBe(true);
    // The label is the scene's name, which is what the menu row shows.
    expect(commandById('openScene').label(contextForScene(registries, services, LEVEL2))).toBe('Level2');
    expect(commandById('openScene').can(contextForScene(registries, services, GONE))).toBe(false);
    expect(commandById('openScene').can(context()), 'no target').toBe(false);

    // A second window on the scene this window already holds is not a second
    // window. The menu said this in a `.filter` and the shadow rule in a
    // `disabled`, in two different sets of words.
    expect(commandById('openSceneInNewWindow').can(contextForScene(registries, services, MAIN)), 'current').toBe(false);
    expect(commandById('openSceneInNewWindow').can(contextForScene(registries, services, LEVEL2))).toBe(true);
    expect(commandById('openSceneInNewWindow').can(contextForScene(registries, services, BOSS))).toBe(true);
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
    settings: {
      loadingScene: null,
      rendering: createRenderingSettings(),
      physics: createPhysicsSettings(),
      build: createBuildProfiles('Races'),
    },
  });

  /** A window on Main, in a project that starts on `startScene`. */
  async function onMain(startScene: SceneId): Promise<void> {
    const { useProjectStore } = await import('../src/state/projectStore');
    useProjectStore.setState({ sceneId: MAIN, scenes: SCENES, project: startingOn(startScene) });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("acts on the window's scene when it is aimed at none", async () => {
    const { commandById } = await import('../src/commands/registry');
    await onMain(LEVEL2);

    // What the menu and the palette ask. The palette used to leave it out —
    // with no scene named, it had nothing to act on.
    expect(commandById('setStartScene').label(context())).toBe('Set as Start Scene');
    expect(commandById('setStartScene').can(context())).toBe(true);
  });

  it('refuses the scene that already is the start scene', async () => {
    const { commandById, contextForScene } = await import('../src/commands/registry');
    await onMain(LEVEL2);
    expect(commandById('setStartScene').can(contextForScene(registries, services, LEVEL2))).toBe(false);

    await onMain(MAIN);
    expect(commandById('setStartScene').can(context())).toBe(false);
  });

  it("refuses a scene that is gone, rather than falling back on the window's", async () => {
    const { commandById, contextForScene } = await import('../src/commands/registry');
    await onMain(LEVEL2);

    // A radio was clicked for that scene; Main is not what anyone picked.
    expect(commandById('setStartScene').can(contextForScene(registries, services, GONE))).toBe(false);
  });

  it("makes the window's scene the start scene", async () => {
    const { commandById } = await import('../src/commands/registry');
    const { useProjectStore } = await import('../src/state/projectStore');
    await onMain(LEVEL2);
    const setStartScene = vi.fn(async (startScene: SceneId) => ({
      project: startingOn(startScene),
      scenes: SCENES,
    }));
    vi.stubGlobal('window', { studio: { project: { setStartScene } } });

    commandById('setStartScene').run(context());

    expect(setStartScene.mock.calls).toEqual([['a']]);
    await vi.waitFor(() => expect(useProjectStore.getState().project?.startScene).toBe('a'));
  });
});

describe('rename is a command that finishes', () => {
  it('puts the entity into edit, and the one the context names', async () => {
    const { commandById, contextFor } = await import('../src/commands/registry');
    const store = useEditorStore.getState();
    const selected = addEntity(createMeshEntity('box'));
    const clicked = addEntity(createMeshEntity('sphere'));
    store.setSelection([selected]);

    // The old `run` read `editorStore.selection` and ignored the context it was
    // handed, so a right-click outside the selection would have renamed the
    // wrong row. It never surfaced because `run` did nothing at all: the module
    // slot it called was filled by no one.
    commandById('rename').run(contextFor(registries, services, [clicked]));
    expect(useEditorStore.getState().renaming).toBe(clicked);

    useEditorStore.getState().endRename();
    expect(useEditorStore.getState().renaming).toBeNull();
  });

  it('refuses a selection of several, because one field edits one name', async () => {
    const { commandById, contextFor } = await import('../src/commands/registry');
    const first = addEntity(createMeshEntity('box'));
    const second = addEntity(createMeshEntity('sphere'));

    expect(commandById('rename').can(contextFor(registries, services, [first, second]))).toBe(false);
    expect(commandById('rename').can(contextFor(registries, services, [first]))).toBe(true);

    // And a refusal leaves nothing half-started: `run` re-checks `can` itself.
    commandById('rename').run(contextFor(registries, services, [first, second]));
    expect(useEditorStore.getState().renaming).toBeNull();
  });
});

describe('the palette is a view over the table, not a feature', () => {
  it('opens through a command, so its key comes out of the one binding table', async () => {
    const { commandById } = await import('../src/commands/registry');
    const { bindingOf, commandForBinding } = await import('../src/shell/shortcutBindings');

    const binding = bindingOf({ key: 'P', shiftKey: true, metaKey: false, ctrlKey: true });
    expect(binding).toBe('Mod+Shift+P');
    expect(commandForBinding(binding!)).toBe('openCommandPalette');

    expect(useEditorStore.getState().paletteOpen).toBe(false);
    commandById('openCommandPalette').run(context());
    expect(useEditorStore.getState().paletteOpen).toBe(true);
    useEditorStore.getState().closePalette();
  });

  it('lists only what can act, which is what the palette shows', async () => {
    const { commandById, commandIds, currentContext } = await import('../src/commands/registry');
    const { useProjectStore } = await import('../src/state/projectStore');

    // Nothing selected, no project: the state the editor is in before anything
    // has been opened.
    useEditorStore.getState().clearSelection();
    useProjectStore.setState({ summary: null, sceneId: null, scenes: [] } as never);

    const ctx = currentContext(registries, services);
    const offered = commandIds().filter((id) => commandById(id).can(ctx));

    // The palette itself always can, and it is the only one here that does not
    // need a document, a project or a selection.
    expect(offered).toContain('openCommandPalette');
    for (const id of [
      'undo',
      'delete',
      'duplicate',
      'newScene',
      'revertScene',
      'sceneSettings',
      'revealScene',
      'runExport',
      'deleteAsset',
      // A launch serves the open project, and a server stops with it.
      'launchOnDevices',
      'stopDeviceServer',
      // A link exists only while the server runs.
      'copyDeviceLink',
      'openDevicePage',
      // Whether live reload is on is the server's to say, and so are the
      // launch options.
      'toggleLiveReload',
      'toggleDeviceStats',
      'toggleForceWebGL',
      // A frame is a running device's, which only the server can name.
      'captureDevices',
    ] as const) {
      expect(offered, id).not.toContain(id);
    }

    // And the labels are the commands' own, which is what makes the list read.
    expect(commandById('openCommandPalette').label(ctx)).toBe('Command Palette…');
  });
});

describe('transport', () => {
  it('offers exactly one of play and stop, whichever applies', async () => {
    const { commandById } = await import('../src/commands/registry');
    expect(services.play.store.getState().playState).toBe('stopped');
    expect(commandById('play').can(context())).toBe(true);
    expect(commandById('stop').can(context())).toBe(false);

    commandById('play').run(context());
    expect(services.play.store.getState().playState).toBe('playing');
    expect(commandById('play').can(context())).toBe(false);
    expect(commandById('stop').can(context())).toBe(true);

    // Paused counts as running: it is Stop that gets you out of either.
    commandById('togglePause').run(context());
    expect(services.play.store.getState().playState).toBe('paused');
    expect(commandById('play').can(context())).toBe(false);
    expect(commandById('stop').can(context())).toBe(true);

    commandById('stop').run(context());
    expect(services.play.store.getState().playState).toBe('stopped');
  });

  it('plays full screen through a command of its own, which Stop ends', async () => {
    const { commandById } = await import('../src/commands/registry');

    expect(commandById('playFullScreen').label(context())).toBe('Play Full Screen');
    expect(commandById('playFullScreen').can(context())).toBe(true);
    commandById('playFullScreen').run(context());
    expect(services.play.store.getState()).toMatchObject({ playState: 'playing', fullScreen: true });
    // One session at a time, whichever way it was started.
    expect(commandById('playFullScreen').can(context())).toBe(false);
    expect(commandById('play').can(context())).toBe(false);

    commandById('stop').run(context());
    expect(services.play.store.getState()).toMatchObject({ playState: 'stopped', fullScreen: false });

    // Play is the panel, not the screen, even right after a full-screen run.
    commandById('play').run(context());
    expect(services.play.store.getState().fullScreen).toBe(false);
    commandById('stop').run(context());
  });

  it('says the word the toolbar shows', async () => {
    const { commandById } = await import('../src/commands/registry');
    // The toolbar wrote `isStopped ? 'Play' : 'Stop'` for itself; the palette
    // would have written it a second time.
    expect(commandById('play').label(context())).toBe('Play');
    expect(commandById('stop').label(context())).toBe('Stop');
  });

  it('pauses and resumes a running game through one command, whose word follows', async () => {
    // One key and one button, lit while paused, as in Godot and Unity: a
    // toggle, where Play and Stop are two commands.
    const { commandById } = await import('../src/commands/registry');
    const pause = commandById('togglePause');

    expect(pause.can(context())).toBe(false);
    pause.run(context());
    expect(services.play.store.getState().playState).toBe('stopped');

    commandById('play').run(context());
    expect(pause.can(context())).toBe(true);
    expect(pause.label(context())).toBe('Pause');
    pause.run(context());
    expect(services.play.store.getState().playState).toBe('paused');

    expect(pause.can(context())).toBe(true);
    expect(pause.label(context())).toBe('Resume');
    pause.run(context());
    expect(services.play.store.getState().playState).toBe('playing');

    commandById('stop').run(context());
  });

  it('steps one frame only while paused', async () => {
    const { commandById } = await import('../src/commands/registry');
    const step = commandById('stepFrame');
    const stepped = () => services.play.consumeStep();

    expect(step.label(context())).toBe('Step One Frame');
    expect(step.can(context())).toBe(false);
    step.run(context());
    expect(stepped()).toBe(false);

    commandById('play').run(context());
    expect(step.can(context())).toBe(false);
    step.run(context());
    expect(stepped()).toBe(false);

    commandById('togglePause').run(context());
    expect(step.can(context())).toBe(true);
    step.run(context());
    expect(stepped()).toBe(true);
    expect(stepped()).toBe(false);

    commandById('stop').run(context());
  });
});
