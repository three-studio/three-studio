import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  ASSETS_DIR,
  SCENES_DIR,
  assertDefined,
  createEmptyScene,
  createEntity,
  createPrefabDoc,
  createPrefabInstance,
  fixedId,
  insertEntity,
  prefabKind,
  scenesLoading,
  scenesPersistent,
  serializeScene,
  writeDocument,
  writeSettings,
  unwrap,
  type AssetId,
  type AssetKind,
  type EntityTemplate,
  type SceneId,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import * as samplesProject from '../../../test/samples/project';
import type { GamePlaces } from '../src/game/contents';
import { gameFromFiles } from '../src/game/fromFiles';
import type { ProjectHost } from '../src/host';
import { createProject, type Project } from '../src/project';
import { builtInRegistries, sidecarText } from './registries';

const registries = builtInRegistries();
samples.activate(registries);
samplesProject.activate(registries);
const host: ProjectHost = { registries, onAssetsChanged: () => undefined };

/*
 * What a game holds, from the project's files alone, for whoever builds one:
 * the scenes chosen and those every game ships, what they reach, and what is
 * named and not there. How a build writes it is whoever builds one's to test.
 */

const MAIN = fixedId('scene', 'main');
const LEVEL = fixedId('scene', 'level');
const HUD = fixedId('scene', 'hud');
const LOADING = fixedId('scene', 'loading');
const HORN = fixedId('asset', 'horn');
const SPARE = fixedId('asset', 'spare');
const SPIN = fixedId('asset', 'spin');
const SLOW = fixedId('asset', 'slow');

const PLACES: GamePlaces = {
  scene: ({ id }) => `s/${id}`,
  asset: ({ entry }) => `a/${entry.id}`,
  bundle: ({ kind }) => `b/${kind}`,
};

/** A project with two signals and a program, a scene that names the horn, and another that names nothing. */
async function project(): Promise<Project> {
  const made = await createProject(host, 'Races', await mkdtemp(join(tmpdir(), 'studio-files-game-')));
  await rm(join(made.path, (await made.load(null)).scenePath));
  await writeScene(made, 'Main', MAIN, [createEntity('Horn', [{ ...samples.beaconType.create(), signalId: HORN }])]);
  await writeScene(made, 'Level', LEVEL);
  await made.setStartScene(MAIN);
  await writeAsset(made, 'signals/Horn.signal', HORN, 'sample.signal', 'x');
  await writeAsset(made, 'signals/Spare.signal', SPARE, 'sample.signal', 'x');
  await writeAsset(made, 'programs/Spin.program', SPIN, 'sample.program', 'spin');
  return made;
}

async function write(target: Project, path: string, text: string): Promise<void> {
  const file = join(target.path, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, 'utf8');
}

async function writeScene(target: Project, name: string, id: SceneId, entities: readonly EntityTemplate[] = []): Promise<void> {
  const scene = { ...createEmptyScene(), id, name };
  for (const entity of entities) insertEntity(scene, entity);
  await write(target, `${SCENES_DIR}/${name}.scene.json`, serializeScene(registries, scene));
}

async function writeAsset(target: Project, path: string, id: AssetId, kind: AssetKind, text: string): Promise<void> {
  await write(target, `${ASSETS_DIR}/${path}`, text);
  await write(target, `${ASSETS_DIR}/${path}.meta.json`, sidecarText(id, kind, {}, registries));
}

const files = (scenes: readonly SceneId[], everyAsset = false) => ({ scenes, everyAsset });

describe('the scenes of a game made from files', () => {
  it('are those chosen, in their order, then the loading scene, then the persistent ones, each once', async () => {
    const target = await project();
    await writeScene(target, 'Hud', HUD);
    await writeScene(target, 'Loading', LOADING);
    await target.setSettings({ [scenesLoading.id]: LOADING, [scenesPersistent.id]: [HUD, LEVEL] });

    const game = await target.gameFromFiles(files([LEVEL, MAIN]));

    expect(game.scenes.map(({ id }) => id)).toEqual([LEVEL, MAIN, LOADING, HUD]);
    // Its entry, and what it loads beside it; neither the level a script goes to nor the loading scene.
    expect([...game.startsOn].sort()).toEqual([HUD, LEVEL].sort());
    expect(game.manifest(PLACES).settings).toEqual({ 'scenes.loading': LOADING, 'scenes.persistent': [HUD, LEVEL] });
    expect(game.warnings).toEqual([
      'The entry scene "Level" is persistent: this build runs it as the active scene, and its first switch replaces it.',
    ]);
  });

  it('go without a loading or a persistent scene that is gone, which is said', async () => {
    const target = await project();
    await target.setSettings({ [scenesLoading.id]: LOADING, [scenesPersistent.id]: [HUD, LEVEL] });

    const game = await target.gameFromFiles(files([MAIN]));

    expect(game.scenes.map(({ id }) => id)).toEqual([MAIN, LEVEL]);
    expect(game.warnings).toEqual([
      'The loading scene (loading) is not in the project any more, so this build has none.',
      'The persistent scene (hud) is not in the project any more, so this build runs without it.',
    ]);
    expect(game.manifest(PLACES).settings).toEqual({ 'scenes.persistent': [LEVEL] });
  });

  it('are refused when one chosen is not there, or none is', async () => {
    const target = await project();
    await expect(target.gameFromFiles(files([MAIN, HUD]))).rejects.toThrow('The project has no scene hud.');
    await expect(target.gameFromFiles(files([]))).rejects.toThrow('none was chosen');
  });

  it('are refused, naming it, when one does not read', async () => {
    const target = await project();
    await write(target, `${SCENES_DIR}/Level.scene.json`, serializeScene(registries, { ...createEmptyScene(), id: LEVEL }).replace('"entities"', '"entries"'));
    await expect(target.gameFromFiles(files([MAIN, LEVEL]))).rejects.toThrow('Scene "Level" could not be read');
  });
});

describe('the assets of a game made from files', () => {
  it('are those its scenes reach, or every one when they are asked for', async () => {
    const target = await project();

    const reached = await target.gameFromFiles(files([MAIN]));
    expect(reached.assets.map(({ entry }) => entry.id)).toEqual([HORN]);
    expect(reached.assetCount).toBe(1);
    expect([...reached.uses.kinds]).toEqual(['sample.signal']);

    const every = await target.gameFromFiles(files([MAIN], true));
    expect(every.assets.map(({ entry }) => entry.id)).toEqual([HORN, SPARE]);
    // The program too, in its kind's one file.
    expect(every.assetCount).toBe(3);
    expect([...every.uses.kinds].sort()).toEqual(['sample.program', 'sample.signal']);
  });

  it('are in their kind’s one file only once something names one of the kind, broken or not', async () => {
    const target = await project();
    await write(target, `${ASSETS_DIR}/programs/Spin.program`, 'wrong line');

    expect((await target.gameFromFiles(files([MAIN]))).bundles).toEqual([]);

    await writeScene(target, 'Level', LEVEL, [createEntity('Runner', [{ ...samples.runnerType.create(), programId: SPIN }])]);
    await expect(target.gameFromFiles(files([MAIN, LEVEL]))).rejects.toThrow('Programs did not compile');

    await write(target, `${ASSETS_DIR}/programs/Spin.program`, 'spin');
    const { bundles, assetCount } = await target.gameFromFiles(files([MAIN, LEVEL]));
    expect(bundles.map(({ kind }) => kind)).toEqual(['sample.program']);
    expect(assetCount).toBe(2);
  });

  it('go without a prefab deleted between the look at the assets and its reading, which is said', async () => {
    const target = await project();
    const crate = samples.boxEntity('Crate');
    const prefab = createPrefabDoc('Crate', [crate.entity], crate.entity.id);
    await target.createDocument(prefabKind.id, 'Crate', writeDocument(registries, prefabKind, prefab), prefab.id);
    await writeScene(target, 'Main', MAIN, [createEntity('Crate', [createPrefabInstance(prefab.id)])]);

    // In the Finder, while the game is made.
    const looked = async () => {
      const { manifest } = await target.listAssets();
      await rm(join(target.path, ASSETS_DIR, 'prefabs', 'Crate.prefab.json'));
      return manifest.assets;
    };
    const game = await gameFromFiles(registries, target.path, looked, files([MAIN]));

    expect(game.warnings).toEqual(['Prefab assets/prefabs/Crate.prefab.json could not be read and is not in this build.']);
  });

  it('go without one that is gone, or a document that does not read, which is said', async () => {
    const target = await project();
    await writeAsset(target, 'tunings/Slow.tuning.json', SLOW, 'sample.tuning', '{}');
    await writeScene(target, 'Main', MAIN, [
      createEntity('Horn', [{ ...samples.beaconType.create(), signalId: fixedId('asset', 'gone') }]),
      createEntity('Relay', [{ ...samples.relayType.create(), tuningId: SLOW }]),
    ]);

    const game = await target.gameFromFiles(files([MAIN]));

    expect(game.assets).toEqual([]);
    expect(game.manifest(PLACES).libraries).toEqual({});
    expect(game.warnings).toEqual([
      'Asset gone is referenced by a scene but is not in the project.',
      expect.stringMatching(/^Tuning assets\/tunings\/Slow\.tuning\.json could not be read and is not in this build:\n/),
    ]);
  });
});

describe('what a game made from files uses', () => {
  it('is every type its scenes hold, and its prefabs, one only a script places among them', async () => {
    const target = await project();
    const crate = samples.boxEntity('Crate');
    const prefab = createPrefabDoc('Crate', [crate.entity], crate.entity.id);
    await target.createDocument(prefabKind.id, 'Crate', writeDocument(registries, prefabKind, prefab), prefab.id);
    await writeScene(target, 'Level', LEVEL, [
      createEntity('Runner', [{ ...samples.runnerType.create(), programId: SPIN, values: { crate: prefab.id } }]),
    ]);

    const { uses, assetCount } = await target.gameFromFiles(files([LEVEL]));

    expect(uses.types).toContain('sample.runner');
    expect(uses.types).not.toContain('sample.beacon');
    expect([...uses.kinds].sort()).toEqual(['prefab', 'sample.program']);
    expect(assetCount).toBe(2);
  });

  it('is said when nobody here knows a type, which is kept as found', async () => {
    const target = await project();
    const instance = createEntity('Crate', [createPrefabInstance(fixedId('asset', 'none'))]);
    const scene = { ...createEmptyScene(), id: LEVEL, name: 'Level' };
    insertEntity(scene, instance);
    const written = JSON.parse(serializeScene(registries, scene));
    written.components['plugin.flicker'] = { [instance.entity.id]: { c1: { id: 'c1', type: 'plugin.flicker', sprite: 'flame' } } };
    written.componentVersions['plugin.flicker'] = 1;
    await write(target, `${SCENES_DIR}/Level.scene.json`, JSON.stringify(written));

    const game = await target.gameFromFiles(files([LEVEL]));

    expect(game.warnings.join('\n')).toMatch(/Scene "Level" uses plugin\.flicker, which this editor does not know/);
    expect(assertDefined(game.scenes[0], 'the level').content.text).toContain('"flame"');
  });
});

describe('the parts of a game', () => {
  it('are the same from its files and from a window that has them open and unchanged', async () => {
    const target = await project();
    await target.setSettings({ 'rendering.exposure': 1.5, [scenesPersistent.id]: [LEVEL] });
    await target.createDocument('sample.tuning', 'Slow', writeDocument(registries, samples.tuningKind, samples.tuningOf(HORN)), SLOW);
    const { project: file, sceneJson } = await target.load(null);
    const { documents } = await target.listAssets();

    const fromWindow = await target.gameContents({
      entry: { id: MAIN, name: 'Main', sceneJson },
      libraries: { 'sample.tuning': { [SLOW]: JSON.parse(assertDefined(documents['sample.tuning']?.[SLOW], 'the tuning')) } },
      settings: unwrap(writeSettings(registries, 'project', {}, file.settings), 'settings'),
    });
    const fromFiles = await target.gameFromFiles(files([MAIN, LEVEL], true));

    expect(fromFiles.scenes.map(({ id, name }) => [id, name])).toEqual(fromWindow.scenes.map(({ id, name }) => [id, name]));
    const filesOf = (parts: typeof fromFiles.assets) => parts.map(({ entry, file: at }) => [entry, at]).sort();
    expect(filesOf(fromFiles.assets)).toEqual(filesOf(fromWindow.assets));
    expect(fromFiles.manifest(PLACES)).toEqual(fromWindow.manifest(PLACES));
    // What whoever builds it chose stands in for the project's name and for every module.
    expect(fromFiles.manifest({ ...PLACES, title: 'Mine', modules: ['sparks'] })).toMatchObject({ title: 'Mine', modules: ['sparks'] });
  });
});
