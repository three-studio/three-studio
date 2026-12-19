import {
  PROJECT_FORMAT_VERSION,
  assertDefined,
  createBuildProfiles,
  createEmptyScene,
  createMeshEntity,
  createModelEntity,
  createPhysicsSettings,
  createRenderingSettings,
  decodeScene,
  fixedId,
  serializeScene,
  type EntityId,
  type PrefabDoc,
  type ProjectFile,
  type SceneEntry,
  type SceneId,
  unwrap,
} from '@three-studio/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { selectDirty, selectSceneUnsaved, selectSelection, selectUndoLabel, selectWindowUnsaved } from '../src/services/documents';
import { prefabWith } from '../../core/test/fixtures';
import { showAssetFile } from '../src/commands/assetCommands';
import { commandById, currentContext } from '../src/commands/registry';
import { addEntity, deleteSelection, renameEntity } from '../src/commands/sceneCommands';
import {
  backToTheScene,
  currentSceneName,
  deleteCurrentScene,
  duplicateCurrentScene,
  newScene,
  openScene,
  renameCurrentScene,
  renameCurrentSceneWithPrompt,
  revealCurrentScene,
  revertCurrentScene,
  saveSceneAs,
  showSceneSettings,
} from '../src/commands/sceneFiles';
import { Selection } from '../src/state/selection';
import { watchUnsaved } from '../src/state/unsaved';
import { builtInRegistries } from './registries';
import { seed, testHost, testServices } from './services';


/*
 * The scene gestures act on the scene, whatever stands in front of it.
 *
 * In Prefab Mode the document is the prefab: Save As wrote the prefab out as a
 * scene, Rename put the scene's name on the prefab, and Delete marked the
 * prefab clean, so the main process went on to prompt about the deleted
 * scene's edits. During Play the scene is locked, and Stop puts back the
 * document Play started from whenever it finds another — its safety net, for a
 * write that went round the lock: Rename's name would be refused and Save As's
 * identity taken back, so both stop the game first.
 *
 * Everything that reaches outside the renderer writes into one ordered log —
 * the bridge, the prefab saves, and Stop — so each test reads what happened in
 * the order it happened.
 */

type Call = [method: string, ...args: unknown[]];
const log: Call[] = [];
const methods = () => log.map(([method]) => method);

/** What each prefab save wrote, beside the log, which only names it. */
const savedPrefabs: PrefabDoc[] = [];
/** What each scene save wrote. */
const written: string[] = [];
/** Each address `retarget` put in place of this window's, so a reload finds its scene. */
const addresses: string[] = [];
/**
 * What the window's scene file holds, as `readScene` answers it: the document as
 * it was saved, unless a test puts something else there — or an error, which
 * the read rejects with.
 */
let file: string | Error = '';
const sceneInAddress = (address: string) => new URL(address).searchParams.get('scene');

/** The prefabs open over the scene, deepest last. */
const openPrefabs = () => services.documents.store.getState().prefabs;
const selection = () => selectSelection(services.documents.store.getState());
const windowUnsaved = () => selectWindowUnsaved(services.documents.store.getState());
const sceneUnsaved = () => selectSceneUnsaved(services.documents.store.getState());

// In path order, as `discoverScenes` hands them over.
const LEVEL_2: SceneEntry = {
  id: fixedId('scene', 'b'),
  name: 'Level 2',
  path: 'scenes/Level 2.scene.json',
  shadowedBy: null,
};
const MAIN: SceneEntry = { id: fixedId('scene', 'a'), name: 'Main', path: 'scenes/Main.scene.json', shadowedBy: null };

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

const entryFor = (id: SceneId, name: string): SceneEntry => ({
  id,
  name,
  path: `scenes/${name}.scene.json`,
  shadowedBy: null,
});

/** Writes a host call into the log, then answers it. */
const record =
  <A extends unknown[], R>(method: string, answer: (...args: A) => R) =>
  (...args: A): R => {
    log.push([method, ...args]);
    return answer(...args);
  };

const registries = builtInRegistries();
// What these gestures ask the window's host, each call written into the log,
// answered by its channel's wire name as the main process answers it.
const services = testServices({
  registries,
  host: testHost({
    'project:saveScene': (input: { scenePath: string; contents: string }) => {
      log.push(['saveScene', input.scenePath]);
      written.push(input.contents);
    },
    'project:createScene': record('createScene', (name: string) => {
      const scene = entryFor(fixedId('scene', 'c'), name);
      return { project: startingOn(MAIN.id), scenes: [LEVEL_2, MAIN, scene], refusedScenes: [], scene };
    }),
    'project:duplicateScene': record('duplicateScene', (_sceneId: string, name: string) => {
      const scene = entryFor(fixedId('scene', 'd'), name);
      return { project: startingOn(MAIN.id), scenes: [LEVEL_2, MAIN, scene], refusedScenes: [], scene };
    }),
    'project:renameScene': record('renameScene', (sceneId: SceneId, name: string) => {
      const scene = entryFor(sceneId, name);
      return { project: startingOn(MAIN.id), scenes: [LEVEL_2, scene], refusedScenes: [], scene };
    }),
    // The main process moves the start scene off the one it deletes.
    'project:deleteScene': record('deleteScene', (_sceneId: string) => ({
      project: startingOn(LEVEL_2.id),
      scenes: [LEVEL_2],
      refusedScenes: [],
    })),
    'project:switchScene': record('switchScene', (_sceneId: string) => true),
    'project:readScene': record('readScene', (_path: string) => {
      if (file instanceof Error) throw file;
      return file;
    }),
    'assets:reveal': record('revealInFileManager', (_path: string) => undefined),
  }).bridge,
});

/**
 * The page a reload lands on, which `retarget` rewrites, and the unsaved flag
 * the window sends, written into the log in its place among the calls.
 */
function installBridge(): void {
  vi.stubGlobal('window', {
    location: { href: 'file:///index.html?scene=a' },
    history: {
      replaceState: (_state: unknown, _unused: string, url: URL | string) =>
        void addresses.push(String(url)),
    },
  });
  vi.spyOn(services.host.project, 'setDirty').mockImplementation((dirty) => void log.push(['setDirty', dirty]));
}

async function answerName(name: string): Promise<void> {
  await vi.waitFor(() => expect(services.dialogs.store.getState().prompt).not.toBeNull());
  services.dialogs.submit(name);
}

async function confirm(): Promise<void> {
  await vi.waitFor(() => expect(services.dialogs.store.getState().confirm).not.toBeNull());
  services.dialogs.accept();
}

async function cancel(): Promise<void> {
  await vi.waitFor(() => {
    const { prompt, confirm } = services.dialogs.store.getState();
    expect(prompt ?? confirm).not.toBeNull();
  });
  services.dialogs.cancel();
}

const CRATE = fixedId('asset', 'prefab-crate');
let crateRoot: EntityId;
/** An entity of the scene's own, which no prefab holds. */
let wall: EntityId;

function named(name: string) {
  const template = createMeshEntity('box');
  template.entity.name = name;
  return template;
}

async function openCrate(): Promise<void> {
  services.documents.openPrefab(CRATE);
}

/** Subscriptions a test made, ended after it whether it passed or not. */
const stops: (() => void)[] = [];

beforeEach(async () => {
  await services.documents.closePrefabs();
  services.play.stop();

  // The document carries the id of the file it was read from, as a loaded one does.
  services.documents.load({ ...createEmptyScene('Main'), id: MAIN.id });
  wall = addEntity(services.documents, named('Wall'));
  services.documents.sceneSaved(services.documents.store.getState().scene.revision);
  file = serializeScene(registries, services.documents.content());
  services.documents.select([]);

  seed(services.project.store, {
    summary: { name: 'Races', path: '/projects/Races', lastOpenedAt: 1 },
    project: startingOn(MAIN.id),
    scenes: [LEVEL_2, MAIN],
    sceneId: MAIN.id,
    scenePath: MAIN.path,
  });

  const root = named('Crate');
  crateRoot = root.entity.id;
  seed(services.assets.store, {
    prefabs: new Map([[CRATE, { ...prefabWith('Crate', [root], crateRoot), id: CRATE }]]),
  });
  vi.spyOn(services.assets, 'savePrefab').mockImplementation(async (assetId, prefab) => {
    log.push(['savePrefab', assetId]);
    savedPrefabs.push(prefab);
  });

  stops.push(
    services.play.store.subscribe((state, before) => {
      // With the document's id at that moment: Stop puts back the document Play
      // started from when it finds another, identity included.
      if (state.playState === 'stopped' && before.playState !== 'stopped') {
        log.push(['stop', services.documents.content().id]);
      }
    }),
  );

  log.length = 0;
  savedPrefabs.length = 0;
  written.length = 0;
  addresses.length = 0;
  installBridge();
});

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  services.dialogs.cancel();
  services.notifications.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('back to the scene', () => {
  it('leaves Prefab Mode before it stops the game', async () => {
    await openCrate();
    renameEntity(services.documents, registries, crateRoot, 'Edited');
    services.play.play();

    await backToTheScene(services, { stopPlay: true });

    // The order Play itself follows: out of the prefab, then the game. An older
    // Stop put back the scene Play started from into whatever the document
    // was; stopped first, it put the scene into the prefab, and leaving then
    // saved the scene into the prefab's file.
    expect(log).toEqual([['savePrefab', CRATE], ['stop', 'a']]);
    expect(savedPrefabs[0]?.entities.get(crateRoot)?.name).toBe('Edited');
    expect(openPrefabs()).toEqual([]);
    expect(services.documents.content().entities.get(wall)).toBeDefined();
  });

  it('leaves the game running when not asked to stop it', async () => {
    await openCrate();
    services.play.play();

    await backToTheScene(services, { stopPlay: false });

    expect(log).toEqual([['savePrefab', CRATE]]);
    expect(services.play.store.getState().playState).toBe('playing');
  });
});

describe('Save As, Rename and Delete from Prefab Mode', () => {
  it('saves the scene as a new file, not the prefab, and stays in the prefab', async () => {
    await openCrate();

    const done = saveSceneAs(registries, services);
    await answerName('Copy');
    await done;

    expect(methods()).toEqual(['savePrefab', 'createScene']);
    const copy = unwrap(decodeScene(registries, log[1]![2] as string), 'Scene file');
    expect(copy.entities.get(wall)).toBeDefined();
    expect(copy.entities.get(crateRoot)).toBeUndefined();
    expect(openPrefabs().map(({ assetId }) => assetId)).toEqual([CRATE]);
    expect(windowUnsaved()).toBe(false);
    expect(services.project.store.getState().scenePath).toBe('scenes/Copy.scene.json');
  });

  it.each([
    [
      'the prompt',
      async () => {
        const done = renameCurrentSceneWithPrompt(services);
        await answerName('Renamed');
        await done;
      },
    ],
    // The Inspector's Name field calls it on blur, with no prompt of its own.
    ['the Inspector', () => renameCurrentScene(services, 'Renamed')],
  ])('renames the scene, not the prefab, through %s', async (_, rename) => {
    await openCrate();

    await rename();

    expect(log).toEqual([
      ['savePrefab', CRATE],
      ['renameScene', 'a', 'Renamed'],
    ]);
    expect(openPrefabs()).toEqual([]);
    expect(services.documents.content().entities.get(wall)).toBeDefined();
    expect(services.documents.content().name).toBe('Renamed');
    expect(selectUndoLabel(services.documents.store.getState())).toBe('Rename scene');
    expect(savedPrefabs[0]?.name).toBe('Crate');
    expect(services.project.store.getState().scenePath).toBe('scenes/Renamed.scene.json');
  });

  it('marks the scene clean, and tells the main process, before it switches', async () => {
    renameEntity(services.documents, registries, wall, 'Edited wall');
    await openCrate();
    stops.push(watchUnsaved(services.host, services.documents));
    log.length = 0;

    const done = deleteCurrentScene(services);
    await confirm();
    await done;

    // "Clean" reaches the main process before the switch, so it does not offer
    // to discard the edits of a scene that has just been deleted.
    expect(log).toEqual([
      ['savePrefab', CRATE],
      ['deleteScene', 'a'],
      ['setDirty', false],
      ['switchScene', 'b'],
    ]);
  });

  it.each([
    ['Save As', () => saveSceneAs(registries, services)],
    ['Rename', () => renameCurrentSceneWithPrompt(services)],
    ['Delete', () => deleteCurrentScene(services)],
  ])('leaves the prefab open and the game running when %s is cancelled', async (_, gesture) => {
    await openCrate();
    services.play.play();

    const done = gesture();
    await cancel();
    await done;

    expect(log).toEqual([]);
    expect(openPrefabs()).toHaveLength(1);
    expect(services.play.store.getState().playState).toBe('playing');
  });

  it.each([
    ['Save As', () => saveSceneAs(registries, services), () => answerName('Copy')],
    ['Rename', () => renameCurrentSceneWithPrompt(services), () => answerName('Renamed')],
    ['Delete', () => deleteCurrentScene(services), confirm],
  ])('stops at a prefab that fails to save, before %s asks anything else', async (_, gesture, answer) => {
    vi.spyOn(services.assets, 'savePrefab').mockImplementation(async (assetId) => {
      log.push(['savePrefab', assetId]);
      throw new Error('disk full');
    });
    await openCrate();

    const done = gesture();
    await answer();
    await done;

    expect(methods()).toEqual(['savePrefab']);
    expect(services.notifications.store.getState().toasts.map((toast) => toast.title)).toContain(
      'Could not do that to the scene',
    );
  });
});

describe('Save As, Rename and Delete during Play', () => {
  it.each([
    ['Save As', () => saveSceneAs(registries, services), () => answerName('Copy'), ['createScene']],
    ['Rename', () => renameCurrentSceneWithPrompt(services), () => answerName('Renamed'), ['renameScene']],
    ['Delete', () => deleteCurrentScene(services), confirm, ['deleteScene', 'switchScene']],
  ])('stops the game once %s has its answer', async (_, gesture, answer, calls) => {
    services.play.play();

    const done = gesture();
    // Asking first: a cancel has to find the game still running.
    expect(services.play.store.getState().playState).toBe('playing');
    await answer();
    await done;

    // During Play the scene is locked, and Stop puts back the document Play
    // started from whenever it finds another: written during Play, Rename's
    // name would be refused and Save As's identity taken back.
    expect(methods()).toEqual(['stop', ...calls]);
  });

  it('keeps the new name in the document once the game has stopped', async () => {
    services.play.play();

    await renameCurrentScene(services, 'Played');

    expect(services.play.store.getState().playState).toBe('stopped');
    expect(services.documents.content().name).toBe('Played');
  });

  it("takes the copy's identity once the game has stopped", async () => {
    services.play.play();

    const done = saveSceneAs(registries, services);
    await answerName('Copy');
    await done;

    expect(log[0]).toEqual(['stop', 'a']);
    expect(services.documents.content().id).toBe('c');
    expect(services.documents.content().name).toBe('Copy');
  });
});

describe('Save As makes a scene of its own', () => {
  /*
   * The copy used to be written with the original's id and name still in the
   * document: two files claiming one scene, the original the one the next walk
   * of `scenes/` hid, and this window on an id no file carried. Every later
   * Cmd+S wrote the original's id into the copy again.
   */
  beforeEach(() => {
    renameEntity(services.documents, registries, wall, 'Edited wall');
    stops.push(watchUnsaved(services.host, services.documents));
    log.length = 0;
  });

  async function saveAs(name: string): Promise<void> {
    const done = saveSceneAs(registries, services);
    await answerName(name);
    await done;
  }

  it('hands the main process its document, then takes the copy’s id and name', async () => {
    const before = { length: services.documents.store.getState().scene.past.length, label: selectUndoLabel(services.documents.store.getState()) };

    await saveAs('Copy');

    // One call, and "clean" told at once: the main process wrote the file.
    expect(methods()).toEqual(['createScene', 'setDirty']);
    expect(log[1]).toEqual(['setDirty', false]);
    const [, name, contents] = log[0]!;
    expect(name).toBe('Copy');
    // As it stands, original id included: the main process is what replaces it.
    const handed = unwrap(decodeScene(registries, contents as string), 'Scene file');
    expect(handed.id).toBe('a');
    expect(handed.entities.get(wall)?.name).toBe('Edited wall');

    expect(services.documents.content().id).toBe('c');
    expect(services.documents.content().name).toBe('Copy');
    // No undo entry: one would put the original's id back into the copy.
    expect({ length: services.documents.store.getState().scene.past.length, label: selectUndoLabel(services.documents.store.getState()) }).toEqual(before);
    expect(windowUnsaved()).toBe(false);

    expect(services.project.store.getState().sceneId).toBe('c');
    expect(services.project.store.getState().scenePath).toBe('scenes/Copy.scene.json');
    expect(addresses.map(sceneInAddress)).toEqual(['c']);
  });

  it('is what the next save writes', async () => {
    await saveAs('Copy');
    renameEntity(services.documents, registries, wall, 'Edited after Save As');

    await services.project.save();

    expect(log.at(-2)).toEqual(['saveScene', 'scenes/Copy.scene.json']);
    const saved = unwrap(decodeScene(registries, written[0]!), 'Scene file');
    expect(saved.id).toBe('c');
    expect(saved.name).toBe('Copy');
    expect(saved.entities.get(wall)?.name).toBe('Edited after Save As');
  });

  it('leaves everything as it was when the main process refuses the name', async () => {
    vi.spyOn(services.host.project, 'createScene').mockRejectedValue(
      new Error('This project already has a scene called "Copy".'),
    );

    await saveAs('Copy');

    expect(services.documents.content().id).toBe('a');
    expect(services.documents.content().name).toBe('Main');
    expect(windowUnsaved()).toBe(true);
    expect(services.project.store.getState().sceneId).toBe('a');
    expect(services.project.store.getState().scenePath).toBe(MAIN.path);
    expect(addresses).toEqual([]);
    expect(services.notifications.store.getState().toasts.map((toast) => toast.title)).toContain(
      'Could not do that to the scene',
    );
  });
});

describe('the gestures that reload the window, from Prefab Mode during Play', () => {
  /*
   * Open Scene, New Scene and Duplicate end with a reload, which ends Prefab
   * Mode and the game by itself, and the main process's unsaved-changes prompt
   * comes with that reload. Leaving or stopping before it would leave the
   * window out of its prefab, its game stopped, behind a Cancel. What the
   * reload would lose is the open prefabs' edits, so those are saved, where
   * they stand.
   */

  /** A prefab open over the scene and edited, the game running, the main process told. */
  async function inAnEditedPrefabWhilePlaying(): Promise<void> {
    await openCrate();
    renameEntity(services.documents, registries, crateRoot, 'Edited');
    services.play.play();
    stops.push(watchUnsaved(services.host, services.documents));
    log.length = 0;
  }

  it('saves the prefab, says the window is clean, then opens the other scene', async () => {
    await inAnEditedPrefabWhilePlaying();

    await openScene(services, LEVEL_2.id);

    expect(log).toEqual([
      ['savePrefab', CRATE],
      ['setDirty', false],
      ['switchScene', 'b'],
    ]);
    // Left to the reload, which a Cancel at the main process's prompt stops.
    expect(openPrefabs()).toHaveLength(1);
    expect(services.play.store.getState().playState).toBe('playing');
  });

  it("leaves the main process holding the scene's unsaved work, for its prompt", async () => {
    renameEntity(services.documents, registries, wall, 'Edited wall');
    await inAnEditedPrefabWhilePlaying();

    await openScene(services, LEVEL_2.id);

    expect(log).toEqual([
      ['savePrefab', CRATE],
      ['switchScene', 'b'],
    ]);
  });

  it("does nothing for the window's own scene", async () => {
    await inAnEditedPrefabWhilePlaying();

    await openScene(services, MAIN.id);

    expect(log).toEqual([]);
    expect(openPrefabs()).toHaveLength(1);
  });

  it.each([
    ['New Scene', () => newScene(services), ['createScene', 'Fresh', null], 'c'],
    ['Duplicate', () => duplicateCurrentScene(services), ['duplicateScene', 'a', 'Fresh'], 'd'],
  ])('%s saves the prefab once it has its name', async (_, gesture, call, created) => {
    await inAnEditedPrefabWhilePlaying();

    const done = gesture();
    expect(log).toEqual([]);
    await answerName('Fresh');
    await done;

    expect(log).toEqual([['savePrefab', CRATE], ['setDirty', false], call, ['switchScene', created]]);
  });

  it.each([
    ['New Scene', () => newScene(services)],
    ['Duplicate', () => duplicateCurrentScene(services)],
  ])('%s cancelled at its name leaves everything as it was', async (_, gesture) => {
    await inAnEditedPrefabWhilePlaying();

    const done = gesture();
    await cancel();
    await done;

    expect(log).toEqual([]);
    expect(openPrefabs()).toHaveLength(1);
    expect(services.play.store.getState().playState).toBe('playing');
  });
});

describe('showing a file', () => {
  /*
   * Nothing here reads or replaces the document, so Prefab Mode and the game are
   * left as they are. What is shown is the file this window saves to.
   */

  it('shows the file this window saves to, not the one that wins its id', async () => {
    // A copy made in the Finder keeps the id, and a space sorts before the dot,
    // so the copy wins `a`. This window still saves to its own file, which is the
    // one a person goes looking for.
    const copy: SceneEntry = { ...MAIN, name: 'Main copy', path: 'scenes/Main copy.scene.json' };
    seed(services.project.store, { scenes: [LEVEL_2, copy, { ...MAIN, shadowedBy: copy.path }] });

    await revealCurrentScene(services);

    expect(log).toEqual([['revealInFileManager', MAIN.path]]);
  });

  it('leaves Prefab Mode open', async () => {
    await openCrate();

    await revealCurrentScene(services);

    expect(log).toEqual([['revealInFileManager', MAIN.path]]);
    expect(openPrefabs()).toHaveLength(1);
  });

  it('leaves the game running', async () => {
    services.play.play();

    await revealCurrentScene(services);

    expect(log).toEqual([['revealInFileManager', MAIN.path]]);
    expect(services.play.store.getState().playState).toBe('playing');
  });

  it('says what the main process said when the file has gone', async () => {
    vi.spyOn(services.host.assets, 'revealInFileManager').mockRejectedValue(
      new Error(
        "Error invoking remote method 'assets:reveal': MissingFileError: There is no file at " +
          'scenes/Main.scene.json: it was moved or deleted outside the editor.',
      ),
    );

    await revealCurrentScene(services);

    expect(services.notifications.store.getState().toasts).toMatchObject([
      {
        kind: 'error',
        title: 'Could not show the scene file',
        description:
          'There is no file at scenes/Main.scene.json: it was moved or deleted outside the editor.',
      },
    ]);
  });

  it("says so for an asset's file too", async () => {
    // The Project panel's folder buttons, which used to drop the refusal: their
    // call was `void`, so a rejection went nowhere a person could see.
    vi.spyOn(services.host.assets, 'revealInFileManager').mockRejectedValue(
      new Error(
        "Error invoking remote method 'assets:reveal': MissingFileError: There is no file at " +
          'assets/crate.glb: it was moved or deleted outside the editor.',
      ),
    );

    await showAssetFile(services, 'assets/crate.glb');

    expect(services.notifications.store.getState().toasts).toMatchObject([
      {
        kind: 'error',
        title: 'Could not show the file',
        description:
          'There is no file at assets/crate.glb: it was moved or deleted outside the editor.',
      },
    ]);
  });
});

describe('Scene Settings', () => {
  /*
   * The scene's own pane is the Inspector with nothing selected. In Prefab Mode
   * that pane is the prefab document's, so the mode is left first, saving the
   * prefab; the game keeps running, since nothing here replaces the document.
   */
  const requests = () => services.ui.store.getState().sceneSettingsRequests;

  it('leaves Prefab Mode, saving the prefab, then empties the selection and asks for the pane', async () => {
    // Something selected in the scene, which leaving the prefab puts back: the
    // selection has to be emptied after leaving, not before.
    services.documents.select([wall]);
    await openCrate();
    const before = requests();

    await showSceneSettings(services);

    expect(log).toEqual([['savePrefab', CRATE]]);
    expect(openPrefabs()).toEqual([]);
    expect(selection()).toEqual([]);
    expect(requests()).toBe(before + 1);
  });

  it('leaves the game running', async () => {
    services.documents.select([wall]);
    services.play.play();
    const before = requests();

    await showSceneSettings(services);

    expect(log).toEqual([]);
    expect(services.play.store.getState().playState).toBe('playing');
    expect(selection()).toEqual([]);
    expect(requests()).toBe(before + 1);
  });

  it('asks again with nothing in the way: a second request is a request', async () => {
    const before = requests();

    await showSceneSettings(services);
    await showSceneSettings(services);

    expect(log).toEqual([]);
    expect(requests()).toBe(before + 2);
  });

  it('stops at a prefab that fails to save, the pane not asked for', async () => {
    vi.spyOn(services.assets, 'savePrefab').mockImplementation(async (assetId) => {
      log.push(['savePrefab', assetId]);
      throw new Error('disk full');
    });
    await openCrate();
    const selected = selection();
    const before = requests();

    await showSceneSettings(services);

    expect(openPrefabs()).toHaveLength(1);
    expect(selection()).toEqual(selected);
    expect(requests()).toBe(before);
    expect(services.notifications.store.getState().toasts.map((toast) => toast.title)).toContain(
      'Could not do that to the scene',
    );
  });
});

describe('Revert Scene', () => {
  /*
   * In place: the document becomes what its file holds, through a load — clean,
   * no history — as the window's reload would give it, without the reload. The
   * file is read before anything is left, so a file that cannot be used leaves
   * Prefab Mode and the game where they were.
   */
  const can = () => commandById('revertScene').can(currentContext(registries, services));

  async function revert(): Promise<void> {
    const done = revertCurrentScene(registries, services);
    await confirm();
    await done;
  }

  const titles = () => services.notifications.store.getState().toasts.map((toast) => toast.title);

  describe('is offered only when there is scene work to drop', () => {
    it('not on a clean scene, and once it is edited', () => {
      expect(can()).toBe(false);
      renameEntity(services.documents, registries, wall, 'Edited wall');
      expect(can()).toBe(true);
    });

    it('with the scene edited behind an untouched prefab', async () => {
      renameEntity(services.documents, registries, wall, 'Edited wall');
      await openCrate();
      expect(can()).toBe(true);
    });

    it('not for an edited prefab over a clean scene, which leaving saves', async () => {
      await openCrate();
      renameEntity(services.documents, registries, crateRoot, 'Edited');
      expect(can()).toBe(false);
    });
  });

  it('puts the document back the way its file has it, clean and with no history', async () => {
    renameEntity(services.documents, registries, wall, 'Edited wall');
    const added = addEntity(services.documents, named('Barrel'));
    services.documents.select([wall, added]);
    stops.push(watchUnsaved(services.host, services.documents));
    log.length = 0;

    await revert();

    // Read and loaded in place: nothing saved, no reload, and the main process
    // told at once that nothing is unsaved.
    expect(log).toEqual([
      ['readScene', MAIN.path],
      ['setDirty', false],
    ]);
    expect(services.documents.content().entities.get(wall)?.name).toBe('Wall');
    expect(services.documents.content().entities.get(added)).toBeUndefined();
    expect(services.documents.content().id).toBe('a');
    expect(selectDirty(services.documents.store.getState())).toBe(false);
    expect(services.documents.store.getState().scene.past).toEqual([]);
    // What the file still holds stays selected.
    expect(selection()).toEqual([wall]);
  });

  it('asks first, in words that say what stays', async () => {
    renameEntity(services.documents, registries, wall, 'Edited wall');

    const done = revertCurrentScene(registries, services);
    await vi.waitFor(() => expect(services.dialogs.store.getState().confirm).not.toBeNull());
    const asked = services.dialogs.store.getState().confirm!;
    services.dialogs.cancel();
    await done;

    expect(asked).toMatchObject({ title: 'Revert "Main"?', confirmLabel: 'Revert', destructive: true });
    expect(asked.message).toContain('Changes already written to materials and prefabs stay.');
  });

  describe('cancelled, leaves everything as it was', () => {
    it('in Prefab Mode', async () => {
      renameEntity(services.documents, registries, wall, 'Edited wall');
      await openCrate();
      log.length = 0;

      const done = revertCurrentScene(registries, services);
      await cancel();
      await done;

      expect(log).toEqual([]);
      expect(openPrefabs()).toHaveLength(1);
      expect(sceneUnsaved()).toBe(true);
    });

    it('during Play', async () => {
      renameEntity(services.documents, registries, wall, 'Edited wall');
      services.play.play();

      const done = revertCurrentScene(registries, services);
      await cancel();
      await done;

      expect(log).toEqual([]);
      expect(services.play.store.getState().playState).toBe('playing');
      expect(services.documents.content().entities.get(wall)?.name).toBe('Edited wall');
    });
  });

  it('reads the file, then leaves Prefab Mode, saving the prefab, then loads', async () => {
    renameEntity(services.documents, registries, wall, 'Edited wall');
    await openCrate();
    renameEntity(services.documents, registries, crateRoot, 'Edited');
    log.length = 0;

    await revert();

    expect(log).toEqual([
      ['readScene', MAIN.path],
      ['savePrefab', CRATE],
    ]);
    expect(savedPrefabs[0]?.entities.get(crateRoot)?.name).toBe('Edited');
    expect(openPrefabs()).toEqual([]);
    expect(services.documents.content().entities.get(wall)?.name).toBe('Wall');
    expect(sceneUnsaved()).toBe(false);
  });

  it('stops the game before it loads, so Stop cannot put the edits back', async () => {
    renameEntity(services.documents, registries, wall, 'Edited wall');
    services.play.play();
    log.length = 0;

    await revert();

    expect(log).toEqual([
      ['readScene', MAIN.path],
      ['stop', 'a'],
    ]);
    expect(services.play.store.getState().playState).toBe('stopped');
    expect(services.documents.content().entities.get(wall)?.name).toBe('Wall');
    expect(selectDirty(services.documents.store.getState())).toBe(false);
  });

  it.each([
    [
      'a file that has gone',
      () =>
        new Error(
          "Error invoking remote method 'project:readScene': MissingFileError: There is no file at " +
            'scenes/Main.scene.json: it was moved or deleted outside the editor.',
        ),
      'There is no file at scenes/Main.scene.json',
    ],
    ['a file that does not read', () => '{', undefined],
    [
      'a file holding another scene',
      () =>
        serializeScene(registries, {
          ...unwrap(decodeScene(registries, file as string), 'Scene file'),
          id: fixedId('scene', 'z'),
          name: 'Intruder',
        }),
      'another scene',
    ],
  ])('refuses %s, and nothing moves', async (_, contents, said) => {
    renameEntity(services.documents, registries, wall, 'Edited wall');
    await openCrate();
    const before = services.documents.content();
    file = contents();
    log.length = 0;

    await revert();

    expect(log).toEqual([['readScene', MAIN.path]]);
    expect(openPrefabs()).toHaveLength(1);
    expect(services.documents.content()).toBe(before);
    expect(sceneUnsaved()).toBe(true);
    const toast = services.notifications.store.getState().toasts.find((t) => t.title === 'Could not revert the scene');
    expect(toast?.kind).toBe('error');
    if (said !== undefined) expect(toast?.description).toContain(said);
  });

  it('loads the file as it is now, changed outside the editor', async () => {
    const outside = unwrap(decodeScene(registries, file as string), 'Scene file');
    assertDefined(outside.entities.get(wall), 'the wall').name = 'Changed outside';
    file = serializeScene(registries, outside);
    renameEntity(services.documents, registries, wall, 'Edited wall');

    await revert();

    expect(services.documents.content().entities.get(wall)?.name).toBe('Changed outside');
    expect(selectDirty(services.documents.store.getState())).toBe(false);
  });

  it('gives the document the name its file holds, as a reload would', async () => {
    // A rename moves the file and writes the new name into the document as an
    // edit, which stays unsaved until the next save — so the file still holds
    // the old one. What Cmd+Z of the rename would give, too.
    await renameCurrentScene(services, 'Renamed');
    log.length = 0;

    await revert();

    expect(log).toEqual([['readScene', 'scenes/Renamed.scene.json']]);
    expect(services.documents.content().name).toBe('Main');
    expect(currentSceneName(services.project)).toBe('Renamed');
  });

  it('says again what the file points at and cannot find', async () => {
    // An entity the session removed, whose model has gone since: the file still
    // holds it, and the revert brings it back.
    const barrel = addEntity(services.documents, createModelEntity(fixedId('asset', 'gone-model'), 'Barrel'));
    services.documents.sceneSaved(services.documents.store.getState().scene.revision);
    file = serializeScene(registries, services.documents.content());
    deleteSelection(services.documents, services.notifications, Selection.of([barrel], services.documents.content()));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    try {
      await revert();

      expect(services.documents.content().entities.get(barrel)).toBeDefined();
      expect(warn.mock.calls.map(([line]) => String(line).split(' to ')[0])).toEqual([
        '[scene] 1 reference',
      ]);
    } finally {
      warn.mockRestore();
    }
    expect(titles()).not.toContain('Could not revert the scene');
  });
});
