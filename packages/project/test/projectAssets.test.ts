import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  ASSETS_DIR,
  MATERIAL_ASSET_VERSION,
  assertDefined,
  createAssetId,
  createMaterial,
  importedAssetPath,
  materialKind,
  textureKind,
} from '@three-studio/core';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { imageSize } from '../src/images/textureProcessing';
import type { ProjectHost } from '../src/host';
import { createProject, openProject, type Project } from '../src/project';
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
const only = async (of: Project) => assertDefined((await of.listAssets()).manifest.assets[0], 'the asset');

describe('the assets of an open project', () => {
  it('are filed, moved and removed, each keeping its id', async () => {
    const target = await project();
    const brick = await only(target);

    // A name taken is suffixed, and the answer says which one the folder got.
    expect(await target.createAssetFolder('props')).toEqual({ number: 2, folder: 'props' });
    const { folder } = await target.createAssetFolder('props');
    expect(folder).not.toBe('props');
    await target.removeAssetFolder(folder);
    await target.moveAsset(brick.path, 'props');
    expect((await target.renameAssetFolder('props', 'walls')).folder).toBe('walls');
    expect(await only(target)).toMatchObject({ id: brick.id, path: 'assets/walls/brick.png', folder: 'walls' });

    // The folder a delete empties goes with it; an empty one goes when it is named.
    await target.removeAsset('assets/walls/brick.png');
    await target.createAssetFolder('later');
    const last = await target.removeAssetFolder('later');
    const { number, manifest } = await target.listAssets();
    expect(number).toBe(last);
    expect(manifest.assets).toEqual([]);
    expect(manifest.folders).not.toContain('walls');
    expect(manifest.folders).not.toContain('later');
  });

  // Dragged onto a folder that holds a file of its name, an asset took that
  // file's place, and its sidecar's: the other's id was gone, and everything
  // that referred to it drew nothing.
  it('lose nothing when one is moved where its name is taken: it takes the next one free', async () => {
    const target = await project();
    const file = (path: string): string => join(target.path, ASSETS_DIR, path);
    await mkdir(file('walls'), { recursive: true });
    await writeFile(file('walls/brick.png'), await readFile(file('textures/brick.png')).then((bytes) => Buffer.concat([bytes, Buffer.from('other')])));
    const text = assertDefined(materialKind.library, 'the material format').write(registries, createMaterial());
    await target.createDocument('material', 'Paint', text, createAssetId());
    await mkdir(file('walls'), { recursive: true });
    await writeFile(file('walls/Paint.material.json'), text, 'utf8');
    await target.rescan();
    const held = async () => new Map((await target.listAssets()).manifest.assets.map((asset) => [asset.path, asset]));
    const before = await held();
    const at = (from: Awaited<ReturnType<typeof held>>, path: string) => assertDefined(from.get(`assets/${path}`), path);

    await target.moveAsset('assets/textures/brick.png', 'walls');
    // By its whole suffix: `Paint.material-1.json` would be read as no material.
    await target.moveAsset('assets/materials/Paint.material.json', 'walls');

    const after = await held();
    expect([...after.keys()].sort()).toEqual([
      'assets/walls/Paint-1.material.json',
      'assets/walls/Paint.material.json',
      'assets/walls/brick-1.png',
      'assets/walls/brick.png',
    ]);
    for (const path of ['walls/brick.png', 'walls/Paint.material.json']) expect(at(after, path)).toEqual(at(before, path));
    expect(at(after, 'walls/brick-1.png')).toMatchObject({ id: at(before, 'textures/brick.png').id, hash: at(before, 'textures/brick.png').hash, name: 'brick-1' });
    expect(at(after, 'walls/Paint-1.material.json')).toMatchObject({ id: at(before, 'materials/Paint.material.json').id, name: 'Paint-1' });
    // What the window was told is what a project opened on the folder finds.
    const found = await (await openProject(host, target.path)).listAssets();
    expect(new Map(found.manifest.assets.map((asset) => [asset.path, asset]))).toEqual(after);

    // Dropped on the folder it is in, it stays as it is.
    await target.moveAsset('assets/walls/brick-1.png', 'walls');
    expect(await held()).toEqual(after);
  });

  it('take new settings, and are drawn through the copy those ask for', async () => {
    const target = await project();
    const { id, path, hash, importedPath } = await only(target);
    expect(importedPath).toBe(importedAssetPath(id, hash, '2048', '.png'));

    await target.setAssetSettings(path, { ...textureKind.create(), maxSize: 512 });
    const applied = await only(target);

    expect(applied.importedPath).toBe(importedAssetPath(id, hash, '512', '.png'));
    expect(await imageSize(join(target.path, applied.importedPath ?? ''))).toEqual({ width: 512, height: 4 });
    expect(applied.settings).toMatchObject({ maxSize: 512 });
  });

  it('hold the documents a window creates and saves, read whole by their library', async () => {
    const target = await project();
    const material = (color: string): string =>
      JSON.stringify({ version: MATERIAL_ASSET_VERSION, material: createMaterial(color) });
    const colorOf = async (id: string): Promise<unknown> =>
      JSON.parse(assertDefined((await target.listAssets()).documents['material']?.[id], 'the material read back'));

    const id = createAssetId();
    await target.createDocument('material', 'Brick', material('#00ff00'), id);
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
