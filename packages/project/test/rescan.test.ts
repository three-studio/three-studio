import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ASSETS_DIR,
  PROJECT_FILE_NAME,
  createEmptyScene,
  serializeScene,
  type AssetDelta,
  type SceneId,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { createProject } from '../src/project';
import { builtInRegistries } from './registries';

/*
 * A look at the open project's folder, asked when a window regains focus: what
 * the Finder, git or a text editor did there meanwhile. Its assets are told as
 * any other change to them is; its file and its scenes are the answer.
 */

const registries = builtInRegistries();

async function project() {
  const told: AssetDelta[] = [];
  const opened = await createProject(
    { registries, playerRoots: [], onAssetsChanged: (delta) => void told.push(delta) },
    'Looked At',
    await mkdtemp(join(tmpdir(), 'studio-rescan-')),
  );
  await opened.listAssets();
  return { opened, told, sceneFile: (name: string) => join(opened.path, 'scenes', `${name}.scene.json`) };
}

/** A scene's text, and the id it carries. */
function scene(name: string): { text: string; id: SceneId } {
  const doc = createEmptyScene(name);
  return { text: serializeScene(registries, doc), id: doc.id };
}

describe('a look at the open project’s folder', () => {
  it('answers the scenes as they stand: one added, one renamed, one it cannot read', async () => {
    const { opened, sceneFile } = await project();
    const [first] = (await opened.rescan()).scenes;
    const boss = scene('Boss');

    await writeFile(sceneFile('Boss'), boss.text, 'utf8');
    await writeFile(sceneFile('Broken'), '{ "id": ', 'utf8');
    await rename(join(opened.path, first?.path ?? ''), sceneFile('Lobby'));

    const { scenes, refusedScenes } = await opened.rescan();
    expect(scenes.map(({ id, path }) => [id, path])).toEqual([
      [boss.id, 'scenes/Boss.scene.json'],
      [first?.id, 'scenes/Lobby.scene.json'],
    ]);
    expect(refusedScenes.map(({ path }) => path)).toEqual(['scenes/Broken.scene.json']);
  });

  it('answers project.json as it stands, and tells what came of the assets', async () => {
    const { opened, told } = await project();
    const file = join(opened.path, PROJECT_FILE_NAME);
    await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), name: 'Renamed' }), 'utf8');
    await writeFile(join(opened.path, ASSETS_DIR, 'textures', 'brick.png'), 'pixels', 'utf8');

    expect((await opened.rescan()).project.name).toBe('Renamed');
    expect(told.map(({ entries }) => entries.map(({ path }) => path))).toEqual([['assets/textures/brick.png']]);

    await opened.rescan();
    expect(told).toHaveLength(1);
  });

  it('is one for everyone who asks before it has begun', async () => {
    const { opened } = await project();

    const asked = [opened.rescan(), opened.rescan()];
    expect(asked[1]).toBe(asked[0]);
    await asked[0];
    expect(opened.rescan()).not.toBe(asked[0]);
  });

  it('refuses a project.json this build does not read, a setting included, with why', async () => {
    const { opened } = await project();
    const file = join(opened.path, PROJECT_FILE_NAME);
    const before = await readFile(file, 'utf8');

    await writeFile(file, JSON.stringify({ ...JSON.parse(before), settings: { 'rendering.maxPixelRatio': 'often' } }), 'utf8');
    await expect(opened.rescan()).rejects.toThrow(/rendering\.maxPixelRatio/);

    await rm(file);
    await expect(opened.rescan()).rejects.toThrow();

    await writeFile(file, before, 'utf8');
    expect((await opened.rescan()).project.name).toBe('Looked At');
  });
});
