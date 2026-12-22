import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  ASSETS_DIR,
  MATERIAL_ASSET_VERSION,
  assertDefined,
  createAssetId,
  createMaterial,
  importedAssetPath,
  textureKind,
} from '@three-studio/core';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { imageSize } from '../src/images/textureProcessing';
import type { ProjectHost } from '../src/host';
import { createProject, type Project } from '../src/project';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
const host: ProjectHost = { registries, playerRoots: [], onAssetsChanged: () => undefined };

/*
 * The asset database as an open project answers for it: what a window may ask
 * of `assets/`, on the project's folder and through its registries.
 *
 * What each call does is held by the tests of the function behind it. Here,
 * that they are one project's: each sees what the one before it did.
 */

/** A new project, with one image in it: 8192 pixels wide, a few kilobytes on disk. */
async function project(): Promise<Project> {
  const made = await createProject(host, 'Assets', await mkdtemp(join(tmpdir(), 'studio-assets-')));
  const file = join(made.path, ASSETS_DIR, 'textures', 'brick.png');
  await mkdir(dirname(file), { recursive: true });
  await sharp({ create: { width: 8192, height: 64, channels: 3, background: '#c87828' } })
    .png()
    .toFile(file);
  return made;
}

/** The project's one asset, as its scan lists it. */
const only = async (of: Project) => assertDefined((await of.listAssets()).assets[0], 'the asset');

describe('the assets of an open project', () => {
  it('are filed, moved and removed, each keeping its id', async () => {
    const target = await project();
    const brick = await only(target);

    expect((await target.createAssetFolder('props')).addedFolders).toEqual(['props']);
    expect((await target.moveAsset(brick.path, 'props')).moved).toMatchObject([
      { from: 'assets/textures/brick.png', to: 'assets/props/brick.png' },
    ]);
    await target.renameAssetFolder('props', 'walls');
    expect(await only(target)).toMatchObject({ id: brick.id, path: 'assets/walls/brick.png', folder: 'walls' });

    // The folder a delete empties goes with it; an empty one goes when it is named.
    expect(await target.removeAsset('assets/walls/brick.png')).toMatchObject({
      removed: ['assets/walls/brick.png'],
      removedFolders: ['walls'],
    });
    await target.createAssetFolder('later');
    expect((await target.removeAssetFolder('later')).removedFolders).toEqual(['later']);
    const { assets, folders } = await target.listAssets();
    expect(assets).toEqual([]);
    expect(folders).not.toContain('later');
  });

  it('take new settings, and are drawn through the copy those ask for', async () => {
    const target = await project();
    const { id, path, hash, importedPath } = await only(target);
    expect(importedPath).toBe(importedAssetPath(id, hash, '2048', '.png'));

    const applied = await target.setAssetSettings(path, { ...textureKind.create(), maxSize: 512 });

    expect(applied.importedPath).toBe(importedAssetPath(id, hash, '512', '.png'));
    expect(await imageSize(join(target.path, applied.importedPath ?? ''))).toEqual({ width: 512, height: 4 });
    expect(await only(target)).toEqual(applied);
  });

  it('hold the documents a window creates and saves, read whole by their library', async () => {
    const target = await project();
    const material = (color: string): string =>
      JSON.stringify({ version: MATERIAL_ASSET_VERSION, material: createMaterial(color) });
    const colorOf = async (id: string): Promise<unknown> =>
      JSON.parse(assertDefined((await target.readLibraries())['material']?.[id], 'the material read back'));

    const id = await target.createDocument('material', 'Brick', material('#00ff00'), createAssetId());
    expect(await colorOf(id)).toMatchObject({ material: { color: '#00ff00' } });

    await target.saveDocument('material', 'assets/materials/Brick.material.json', material('#ff0000'));
    expect(await colorOf(id)).toMatchObject({ material: { color: '#ff0000' } });
  });

  it('are refused outside the project, as every path a window names', async () => {
    const target = await project();
    await writeFile(join(target.path, '..', 'outside.png'), 'private', 'utf8');

    await expect(target.moveAsset('../outside.png', 'textures')).rejects.toThrow(/outside the project/);
    await expect(target.removeAsset('../outside.png')).rejects.toThrow(/outside the project/);
    await expect(target.createAssetFolder('../../escaped')).rejects.toThrow(/outside the project/);
  });
});
