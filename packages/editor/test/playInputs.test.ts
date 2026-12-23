import {
  LAUNCH_SNAPSHOT_VERSION,
  PROJECT_FORMAT_VERSION,
  createEmptyScene,
  createMaterial,
  createMeshEntity,
  createPhysicsMaterial,
  createStarterScene,
  documentsOf,
  fixedId,
  serializeScene,
  type PrefabDoc,
  type ProjectFile,
  type Vec3,
  prefabKind,
  materialKind,
  physicsMaterialKind,
} from '@three-studio/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prefabWith } from '../../core/test/fixtures';
import { addEntity } from '../src/commands/sceneCommands';
import { readPlayInputs as readInputs } from '../src/viewport/PlaySession';
import { playSceneSource } from '../src/viewport/PlaySession';
import { builtInRegistries } from './registries';
import { seed, testServices, seedDocuments, watchSaves } from './services';

const registries = builtInRegistries();

/*
 * What Play runs and what a device launch sends are one reading of the window,
 * the play service's. Two readings drift: a device that runs something other
 * than what Play would is a device that cannot be trusted to show what is on
 * screen. What a launch sends while the game runs is `playSession.test.ts`'s.
 */

const services = testServices({ registries });
/** What Play would run now, read over the window's services. */
const readPlayInputs = () => readInputs(services);

const SCENE_ID = fixedId('scene', 'window-scene');
const PREFAB_ID = fixedId('asset', 'prefab-under-test');
const MATERIAL_ID = fixedId('asset', 'material-under-test');

const gravity: Vec3 = [0, -3, 0];
const settings = { 'rendering.exposure': 1.5, 'physics.gravity': gravity, 'scenes.loading': fixedId('scene', 'loading-scene') };

const project: ProjectFile = {
  version: PROJECT_FORMAT_VERSION,
  name: 'Inputs',
  engineVersion: '0.1.0',
  startScene: SCENE_ID,
  settings,
};

beforeEach(async () => {
  // The document carries an id of its own that is not the window's, which is
  // exactly the case the entry's id must not be read from.
  services.documents.load(createEmptyScene());
  seed(services.project.store, {
    project,
    sceneId: SCENE_ID,
    scenes: [{ id: SCENE_ID, name: 'Level One', path: 'scenes/level-one.scene.json', shadowedBy: null }],
  });
  const root = createMeshEntity('box');
  root.entity.name = 'Crate';
  // Filed under its own id, as the main process reads a prefab.
  seedDocuments(services.assets, prefabKind, new Map([[PREFAB_ID, { ...prefabWith('Crate', [root], root.entity.id), id: PREFAB_ID }]]));
  seedDocuments(services.assets, materialKind, new Map([[MATERIAL_ID, createMaterial()]]));
  seedDocuments(services.assets, physicsMaterialKind, new Map([[fixedId('asset', 'ice'), createPhysicsMaterial()]]));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('what Play runs, read in one place', () => {
  const saved: [string, PrefabDoc][] = [];

  beforeEach(() => {
    saved.length = 0;
    watchSaves(services.assets).on(prefabKind, (assetId, prefab) => saved.push([assetId, prefab]));
  });

  it('reads the scene on screen under the window’s id and name, with the project’s settings', () => {
    const inputs = readPlayInputs();

    expect(inputs.version).toBe(LAUNCH_SNAPSHOT_VERSION);
    expect(inputs.entry.id).toBe(SCENE_ID);
    expect(inputs.entry.id).not.toBe(services.documents.content().id);
    expect(inputs.entry.name).toBe('Level One');
    expect(inputs.entry.scene).toBe(services.documents.content());
    // As the project file holds them, overrides by id: what a launch carries.
    expect(inputs.settings).toEqual(settings);
    // Every kind the window holds, each table its own: no copy is taken.
    expect([...inputs.libraries.keys()].sort()).toEqual(['material', 'physicsMaterial', 'prefab']);
    expect(documentsOf(inputs.libraries, materialKind)).toBe(services.assets.library(materialKind).documents);
    expect(documentsOf(inputs.libraries, physicsMaterialKind)).toBe(services.assets.library(physicsMaterialKind).documents);
    expect(documentsOf(inputs.libraries, prefabKind)).toBe(services.assets.library(prefabKind).documents);
  });

  it('reads the scene set aside in Prefab Mode, with the prefab as edited, and saves nothing', async () => {
    const scene = services.documents.content();
    services.documents.openPrefab(PREFAB_ID);
    const inside = createMeshEntity('box');
    addEntity(services.documents, inside);

    const inputs = readPlayInputs();

    expect(inputs.entry.id).toBe(SCENE_ID);
    expect(inputs.entry.name).toBe('Level One');
    expect(inputs.entry.scene).toBe(scene);
    expect(documentsOf(inputs.libraries, prefabKind).get(PREFAB_ID)?.entities.get(inside.entity.id)).toBeDefined();
    expect(saved).toEqual([]);
    expect(services.documents.store.getState().prefabs).toHaveLength(1);
  });
});

describe('the scenes a running game reaches', () => {
  /*
   * A script that restarts the level asks for the scene it is in, by id or by
   * name. The saved file used to answer, so a restart dropped every unsaved
   * edit: the game on screen was the edited scene right up to the moment a
   * script reloaded it.
   */
  const OTHER = { id: fixedId('scene', 'other-scene'), name: 'Boss', path: 'scenes/boss.scene.json', shadowedBy: null };

  function givenTwoScenes(): { reads: string[]; readFile: (path: string) => Promise<string> } {
    seed(services.project.store, {
      scenes: [
        { id: SCENE_ID, name: 'Level One', path: 'scenes/level-one.scene.json', shadowedBy: null },
        OTHER,
      ],
    });
    const reads: string[] = [];
    const boss = createStarterScene();
    boss.name = 'Boss';
    return {
      reads,
      readFile: async (path) => {
        reads.push(path);
        return serializeScene(registries, boss);
      },
    };
  }

  it('answers the entry, by id or by name, with what Play started from, a new copy each time', async () => {
    const { reads, readFile } = givenTwoScenes();
    const unsaved = createMeshEntity('box');
    addEntity(services.documents, unsaved);
    const entry = readPlayInputs().entry;
    const source = playSceneSource(registries, services.project, entry, readFile);

    const byId = await source.read(SCENE_ID);
    const byName = await source.read('Level One');

    for (const scene of [byId, byName]) {
      expect(scene.entities.get(unsaved.entity.id)).toBeDefined();
      expect(scene).toEqual(entry.scene);
      expect(scene).not.toBe(entry.scene);
    }
    expect(byId).not.toBe(byName);
    expect(reads).toEqual([]);
  });

  it('reads any other scene from its file, by id or by name', async () => {
    const { reads, readFile } = givenTwoScenes();
    const source = playSceneSource(registries, services.project, readPlayInputs().entry, readFile);

    expect((await source.read('Boss')).name).toBe('Boss');
    expect((await source.read(OTHER.id)).name).toBe('Boss');
    expect(reads).toEqual([OTHER.path, OTHER.path]);
  });

  it('refuses a scene the project does not have, and names it', async () => {
    const { readFile } = givenTwoScenes();
    const source = playSceneSource(registries, services.project, readPlayInputs().entry, readFile);

    await expect(source.read('Nowhere')).rejects.toThrow('No scene "Nowhere"');
  });
});
