import {
  PROJECT_FORMAT_VERSION,
  createEmptyScene,
  createEntity,
  createPrefabInstance,
  defaultSettings,
  emptyManifest,
  fixedId,
  serializeScene,
  type AssetEntry,
  type ProjectFile,
  type SceneEntry,
  type SceneId,
  prefabKind,
} from '@three-studio/core';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import * as samples from '../../../test/samples/core';
import { prefabWith, sceneWith } from '../../core/test/fixtures';
import { deleteCurrentScene, duplicateCurrentScene, newSceneWithPrompt } from '../src/commands/sceneFiles';
import { addEntity, renameEntity } from '../src/commands/sceneCommands';
import { selectSceneUnsaved, selectWindowUnsaved } from '../src/services/documents';
import type { EditorServices } from '../src/services/services';
import { sampledRegistries } from './registries';
import { assetsHost, lateAssets, savingInto, seed, testServices, seedDocuments, type HeldAssets } from './services';

/*
 * A window shows another scene in place: no reload. It brings forward the
 * window that shows the scene, if one does, and does nothing else; otherwise it
 * saves its open prefabs, asks about the scene's unsaved work — Save, Don't
 * Save, Cancel —, reads the target, and claims it from the main process; only
 * then does the game stop and the scene document give way, clean and empty.
 * Until the claim, nothing the person was doing has gone: a Cancel, a refused
 * file or a refused claim leaves Play running and Prefab Mode open.
 */

const registries = sampledRegistries();

const MAIN: SceneEntry = { id: fixedId('scene', 'a'), name: 'Main', path: 'scenes/Main.scene.json', shadowedBy: null };
const BOSS: SceneEntry = { id: fixedId('scene', 'b'), name: 'Boss', path: 'scenes/Boss.scene.json', shadowedBy: null };
const CRATE = fixedId('asset', 'crate');

const startingOn = (startScene: SceneId): ProjectFile => ({
  version: PROJECT_FORMAT_VERSION,
  name: 'Races',
  engineVersion: '0.1.0',
  startScene,
  settings: {},
});

const crateEntry: AssetEntry = {
  id: CRATE,
  name: 'Crate',
  kind: 'prefab',
  path: 'assets/prefabs/Crate.prefab.json',
  folder: 'prefabs',
  sizeBytes: 1,
  modifiedAt: 1,
  importedAt: 1,
  hash: 'h',
  settings: defaultSettings(registries, 'prefab', 'assets/prefabs/Crate.prefab.json'),
  importedPath: null,
};

/** A scene's file as the main process reads it: the scene, under its own id, with one entity. */
function fileOf(entry: SceneEntry, entity: string): string {
  const scene = { ...createEmptyScene(entry.name), id: entry.id };
  const template = samples.boxEntity(entity);
  scene.entities.set(template.entity.id, template.entity);
  return serializeScene(registries, scene);
}

/** What the main process answers, which each test may change before it switches. */
interface Main {
  /** Whether another window shows the scene asked for. */
  shownElsewhere: boolean;
  /** Whether the claim succeeds. */
  claims: boolean;
  /** A scene write that fails. */
  saveFails: boolean;
  /** Each scene file by its path. */
  files: Map<string, string>;
  /** The project's assets, as it lists them. */
  assets: () => HeldAssets | Promise<HeldAssets>;
}

function sceneChange(entry: SceneEntry) {
  return { project: startingOn(MAIN.id), scenes: [BOSS, MAIN, entry], refusedScenes: [], scene: entry };
}

/**
 * A window on Main, a clean scene with one entity, the Crate prefab in its
 * project, and a main process answering from `main`, which a test may change
 * before it switches. Its address is the window's, which a switch rewrites.
 */
function windowOnMain() {
  const main: Main = {
    shownElsewhere: false,
    claims: true,
    saveFails: false,
    files: new Map([
      [MAIN.path, fileOf(MAIN, 'Wall')],
      [BOSS.path, fileOf(BOSS, 'Boss')],
    ]),
    assets: () => ({ assets: [crateEntry] }),
  };
  const host = assetsHost(() => main.assets(), () => ({
    'project:focusScene': () => main.shownElsewhere,
    'project:switchScene': () => main.claims,
    'project:readScene': (path: string) => {
      const file = main.files.get(path);
      if (file === undefined) throw new Error(`There is no file at ${path}.`);
      return file;
    },
    'project:saveScene': (scenePath: string, contents: string) => {
      if (main.saveFails) throw new Error('disk full');
      main.files.set(scenePath, contents);
    },
    'project:createScene': (name: string) => {
      const entry: SceneEntry = { id: fixedId('scene', 'new'), name, path: `scenes/${name}.scene.json`, shadowedBy: null };
      main.files.set(entry.path, fileOf(entry, 'Fresh'));
      return sceneChange(entry);
    },
    'project:duplicateScene': (_sceneId: string, name: string) => {
      const entry: SceneEntry = { id: fixedId('scene', 'copy'), name, path: `scenes/${name}.scene.json`, shadowedBy: null };
      main.files.set(entry.path, fileOf(entry, 'Copied'));
      return sceneChange(entry);
    },
    'project:deleteScene': () => ({ project: startingOn(BOSS.id), scenes: [BOSS], refusedScenes: [] }),
    'assets:saveDocument': savingInto(() => services.assets),
  }));
  const services: EditorServices = testServices({ registries, host: host.bridge });

  let address = `file:///index.html?scene=${MAIN.id}`;
  vi.stubGlobal('window', {
    location: {
      get href() {
        return address;
      },
    },
    history: { replaceState: (_state: unknown, _unused: string, url: URL | string) => void (address = String(url)) },
  });

  const crate = samples.boxEntity('Crate');
  seed(services.assets.store, { manifest: { ...emptyManifest(), assets: [crateEntry] } });
  seedDocuments(services.assets, prefabKind, new Map([[CRATE, { ...prefabWith('Crate', [crate], crate.entity.id), id: CRATE }]]));
  seed(services.project.store, {
    summary: { name: 'Races', path: '/projects/Races', lastOpenedAt: 1 },
    project: startingOn(MAIN.id),
    scenes: [BOSS, MAIN],
    sceneId: MAIN.id,
    scenePath: MAIN.path,
  });
  const opening = host.invoked.length;
  services.documents.load({ ...createEmptyScene('Main'), id: MAIN.id });
  const wall = addEntity(services.documents, samples.boxEntity('Wall'));
  services.documents.sceneSaved(services.documents.store.getState().scene.revision);

  const documents = () => services.documents.store.getState();
  const sceneInAddress = () => new URL(address).searchParams.get('scene');
  return {
    main,
    services,
    wall,
    crateRoot: crate.entity.id,
    documents,
    sceneInAddress,
    /** The calls the window made since it opened, by wire name, in order. */
    calls: () => host.invoked.slice(opening).map(([name]) => name),
    toasts: () => services.notifications.store.getState().toasts.map((toast) => toast.title),
    /** The scene edited, a prefab open over it and edited, and the game running. */
    busy(): void {
      renameEntity(services.documents, registries, wall, 'Edited wall');
      services.documents.openPrefab(CRATE);
      renameEntity(services.documents, registries, crate.entity.id, 'Edited crate');
      services.play.play();
    },
    /** Asks for the scene, and answers the prompt the switch puts up. */
    async openAnswering(sceneId: SceneId, answer: (services: EditorServices) => void): Promise<void> {
      const done = services.project.openScene(sceneId);
      await vi.waitFor(() => expect(services.dialogs.store.getState().confirm).not.toBeNull());
      answer(services);
      await done;
    },
    /** Everything still as `busy` left it: on Main, edited, in the prefab, the game running. */
    expectUntouched(): void {
      expect(services.project.store.getState().sceneId).toBe(MAIN.id);
      expect(documents().scene.content.id).toBe(MAIN.id);
      expect(selectSceneUnsaved(documents())).toBe(true);
      expect(documents().prefabs.map(({ assetId }) => assetId)).toEqual([CRATE]);
      expect(services.play.store.getState().playState).toBe('playing');
      expect(sceneInAddress()).toBe(MAIN.id);
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a scene shown in another window', () => {
  it('is brought forward, and nothing else happens: no prefab saved, no prompt', async () => {
    const { main, services, documents, calls, busy, expectUntouched } = windowOnMain();
    main.shownElsewhere = true;
    busy();

    await services.project.openScene(BOSS.id);

    expect(calls()).toEqual(['project:focusScene']);
    expect(services.dialogs.store.getState().confirm).toBeNull();
    expect(selectWindowUnsaved(documents())).toBe(true);
    expectUntouched();
  });
});

describe('the unsaved work', () => {
  it('has the open prefabs saved before the prompt, and left open', async () => {
    const { services, documents, calls, busy } = windowOnMain();
    busy();

    const done = services.project.openScene(BOSS.id);
    await vi.waitFor(() => expect(services.dialogs.store.getState().confirm).not.toBeNull());

    expect(calls()).toEqual(['project:focusScene', 'assets:saveDocument']);
    expect(documents().prefabs.map(({ assetId }) => assetId)).toEqual([CRATE]);
    expect(documents().prefabs[0]?.savedRevision).toBe(documents().prefabs[0]?.revision);
    expect(services.dialogs.store.getState().confirm).toMatchObject({
      title: 'Save changes to "Main"?',
      message: 'Opening "Boss" discards them otherwise.',
      confirmLabel: 'Save',
      alternative: { label: "Don't Save" },
    });
    services.dialogs.cancel();
    await done;
  });

  it('is saved, then the scene switches, on Save', async () => {
    const { main, services, wall, calls, openAnswering } = windowOnMain();
    renameEntity(services.documents, registries, wall, 'Edited wall');

    await openAnswering(BOSS.id, (window) => window.dialogs.accept());

    expect(calls()).toEqual(['project:focusScene', 'project:saveScene', 'project:readScene', 'project:switchScene']);
    expect(main.files.get(MAIN.path)).toContain('Edited wall');
    expect(services.project.store.getState().sceneId).toBe(BOSS.id);
  });

  it("is dropped, and the file left as it was, on Don't Save", async () => {
    const { main, services, wall, calls, openAnswering } = windowOnMain();
    renameEntity(services.documents, registries, wall, 'Edited wall');
    const before = main.files.get(MAIN.path);

    await openAnswering(BOSS.id, (window) => window.dialogs.alternate());

    expect(calls()).toEqual(['project:focusScene', 'project:readScene', 'project:switchScene']);
    expect(main.files.get(MAIN.path)).toBe(before);
    expect(services.project.store.getState().sceneId).toBe(BOSS.id);
  });

  it('keeps everything as it was on Cancel: the game runs on, the prefab stays open', async () => {
    const { calls, busy, openAnswering, expectUntouched } = windowOnMain();
    busy();

    await openAnswering(BOSS.id, (window) => window.dialogs.cancel());

    expect(calls()).toEqual(['project:focusScene', 'assets:saveDocument']);
    expectUntouched();
  });

  it('stops the switch when its save fails, which the window says as for any save', async () => {
    const { main, services, wall, documents, calls, openAnswering } = windowOnMain();
    main.saveFails = true;
    renameEntity(services.documents, registries, wall, 'Edited wall');

    await openAnswering(BOSS.id, (window) => window.dialogs.accept());

    expect(calls()).toEqual(['project:focusScene', 'project:saveScene']);
    expect(services.project.store.getState().error).toBe('disk full');
    expect(services.project.store.getState().sceneId).toBe(MAIN.id);
    expect(documents().scene.content.entities.get(wall)?.name).toBe('Edited wall');
  });

  it('is not asked about when there is none', async () => {
    const { services, calls } = windowOnMain();
    await services.project.openScene(BOSS.id);

    expect(calls()).toEqual(['project:focusScene', 'project:readScene', 'project:switchScene']);
    expect(services.dialogs.store.getState().confirm).toBeNull();
  });
});

describe('a switch that cannot go through', () => {
  it('reports a target the editor refuses, and changes nothing', async () => {
    const { main, calls, toasts, busy, openAnswering, expectUntouched } = windowOnMain();
    main.files.set(BOSS.path, '{');
    busy();

    await openAnswering(BOSS.id, (window) => window.dialogs.alternate());

    expect(calls()).not.toContain('project:switchScene');
    expect(toasts()).toEqual(['1 file could not be read']);
    expectUntouched();
  });

  it('leaves everything as it was when the claim is refused', async () => {
    const { main, calls, busy, openAnswering, expectUntouched } = windowOnMain();
    main.claims = false;
    busy();

    await openAnswering(BOSS.id, (window) => window.dialogs.alternate());

    expect(calls().at(-1)).toBe('project:switchScene');
    expectUntouched();
  });

  it('does nothing for the scene already shown', async () => {
    const { services, calls, busy, expectUntouched } = windowOnMain();
    busy();

    await services.project.openScene(MAIN.id);

    expect(calls()).toEqual([]);
    expectUntouched();
  });
});

describe('after a switch', () => {
  it('shows the scene alone: the game stopped, a clean document with no history or selection, no prefab', async () => {
    const { services, crateRoot, documents, sceneInAddress, busy, openAnswering } = windowOnMain();
    busy();
    services.documents.select([crateRoot]);

    await openAnswering(BOSS.id, (window) => window.dialogs.alternate());

    expect(services.play.store.getState().playState).toBe('stopped');
    const { scene, prefabs } = documents();
    expect(scene.content.id).toBe(BOSS.id);
    expect([...scene.content.entities.values()].map(({ name }) => name)).toEqual(['Boss']);
    expect({ past: scene.past, future: scene.future, selection: scene.selection }).toEqual({
      past: [],
      future: [],
      selection: [],
    });
    expect(selectWindowUnsaved(documents())).toBe(false);
    expect(prefabs).toEqual([]);
    // Where the window saves and what a reload reopens. What a Play tuned goes
    // with the scene id, which the Play session follows.
    expect(services.project.store.getState()).toMatchObject({ sceneId: BOSS.id, scenePath: BOSS.path });
    expect(sceneInAddress()).toBe(BOSS.id);
  });
});

/*
 * A project opened for the first time lists its assets once the copies of its
 * large files are made. Asked before that, what a scene points at and cannot
 * find was everything it names.
 */
describe('a scene shown before the assets are listed', () => {
  it('says what it cannot find once they are, and the scene left meanwhile says nothing', async () => {
    const { main, services } = windowOnMain();
    const late = lateAssets({ assets: [crateEntry] });
    main.assets = late.held;
    seed(services.assets.store, { manifest: emptyManifest() });
    /** A scene's file, its one entity naming the crate, which the project holds, and a signal it does not. */
    const naming = (entry: SceneEntry, entity: string): string => {
      const beacon = { ...samples.beaconType.create(), signalId: fixedId('asset', 'gone-signal') };
      const scene = sceneWith([createEntity(entity, [beacon, createPrefabInstance(CRATE)])]);
      return serializeScene(registries, { ...scene, id: entry.id, name: entry.name });
    };
    main.files.set(BOSS.path, naming(BOSS, 'Boss'));
    const said: unknown[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation((line) => void said.push(line));
    onTestFinished(() => warn.mockRestore());

    services.project.adopt({
      summary: { name: 'Races', path: '/projects/Races', lastOpenedAt: 1 },
      project: startingOn(MAIN.id),
      scenes: [BOSS, MAIN],
      refusedScenes: [],
      sceneId: MAIN.id,
      scenePath: MAIN.path,
      sceneJson: naming(MAIN, 'Wall'),
    });
    await services.project.openScene(BOSS.id);
    expect(said).toEqual([]);

    late.land();
    await vi.waitFor(() => expect(services.assets.byId(CRATE)).toBeDefined());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(said).toEqual([expect.stringContaining('1 reference to assets this project does not have: Boss → gone-signal')]);
  });
});

describe('the gestures that change scene go through it', () => {
  it.each([
    ['New Scene', newSceneWithPrompt, 'project:createScene', fixedId('scene', 'new')],
    ['Duplicate', duplicateCurrentScene, 'project:duplicateScene', fixedId('scene', 'copy')],
  ])('%s creates the file, then shows it', async (_, gesture, created, sceneId) => {
    const { services, documents, calls } = windowOnMain();

    const done = gesture(services);
    await vi.waitFor(() => expect(services.dialogs.store.getState().prompt).not.toBeNull());
    services.dialogs.submit('Fresh');
    await done;

    expect(calls()).toEqual([created, 'project:focusScene', 'project:readScene', 'project:switchScene']);
    expect(services.project.store.getState().sceneId).toBe(sceneId);
    expect(services.project.store.getState().scenes.map(({ id }) => id)).toContain(sceneId);
    expect(documents().scene.content.id).toBe(sceneId);
  });

  it('New Scene leaves its file when the switch is cancelled', async () => {
    const { services, wall, calls } = windowOnMain();
    renameEntity(services.documents, registries, wall, 'Edited wall');

    const done = newSceneWithPrompt(services);
    await vi.waitFor(() => expect(services.dialogs.store.getState().prompt).not.toBeNull());
    services.dialogs.submit('Fresh');
    await vi.waitFor(() => expect(services.dialogs.store.getState().confirm).not.toBeNull());
    services.dialogs.cancel();
    await done;

    expect(calls()).toEqual(['project:createScene', 'project:focusScene']);
    expect(services.project.store.getState().sceneId).toBe(MAIN.id);
    expect(services.project.store.getState().scenes.map(({ name }) => name)).toContain('Fresh');
  });

  it('Delete shows the start scene, asking nothing about the work of the scene deleted', async () => {
    const { services, documents, calls, busy } = windowOnMain();
    busy();

    const done = deleteCurrentScene(services);
    await vi.waitFor(() => expect(services.dialogs.store.getState().confirm).not.toBeNull());
    services.dialogs.accept();
    await done;

    expect(calls()).toEqual([
      'assets:saveDocument',
      'project:deleteScene',
      'project:focusScene',
      'project:readScene',
      'project:switchScene',
    ]);
    expect(services.project.store.getState()).toMatchObject({ sceneId: BOSS.id, scenes: [BOSS] });
    expect(documents().scene.content.id).toBe(BOSS.id);
  });
});
