import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  ASSETS_DIR,
  ASSET_META_SUFFIX,
  CACHE_DIR,
  assertDefined,
  createAssetId,
  importedAssetPath,
  textureKind,
  writeDocument,
  type AssetEntry,
  type AssetManifest,
} from '@three-studio/core';
import { emptyAssetChange } from '../src/assets/assetChange';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as samples from '../../../test/samples/core';
import { createAssetIndex, type AssetIndex, type AssetState } from '../src/assets/assetIndex';
import { createDocument, saveDocument } from '../src/assets/assetLibraries';
import { moveAsset, renameAssetFolder } from '../src/assets/assetMutations';
import { applyAssetSettings } from '../src/assets/assetScan';
import { builtInRegistries, sidecarText } from './registries';
import { scanAssets } from './scan';

const registries = builtInRegistries();
samples.activate(registries);

/*
 * The open project's assets, held between two calls: what the index holds is
 * what a project opened on the folder would find, whatever wrote there and in
 * whichever order it was asked.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

async function folder(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'studio-asset-index-'));
  await mkdir(join(root, ASSETS_DIR), { recursive: true });
  return root;
}

const indexOf = (root: string): AssetIndex => createAssetIndex({ registries, projectPath: root, onChanged: () => undefined });

/** Puts a file under `assets/`, with a sidecar of its own when it is given an id. */
async function put(root: string, path: string, bytes: string | Buffer = 'bytes', id?: string): Promise<string> {
  const file = join(root, ASSETS_DIR, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, bytes);
  if (id !== undefined) await writeFile(`${file}${ASSET_META_SUFFIX}`, sidecarText(id, 'texture'), 'utf8');
  return file;
}

/** An image past the default Max size, whose copy takes long enough to be raced. */
const big = (): Promise<Buffer> =>
  sharp({ create: { width: 8192, height: 4096, channels: 3, background: '#c87828' } }).png().toBuffer();

const paths = ({ assets }: AssetManifest): string[] => assets.map((asset) => asset.path).sort();
const held = async (index: AssetIndex): Promise<AssetManifest> => (await index.snapshot()).manifest;
const at = ({ assets }: AssetManifest, path: string): AssetEntry =>
  assertDefined(assets.find((asset) => asset.path === path), path);

/** What the index holds is what a first look at the folder finds, whatever the order. */
async function expectAsOnDisk(root: string, manifest: AssetManifest): Promise<void> {
  const byPath = (a: AssetEntry, b: AssetEntry): number => (a.path < b.path ? -1 : 1);
  const found = await scanAssets(registries, root);
  expect({ ...manifest, assets: [...manifest.assets].sort(byPath) }).toEqual({ ...found, assets: found.assets.sort(byPath) });
}

const tuningText = (gain: number): string => writeDocument(registries, samples.tuningKind, { ...samples.tuningOf(null), gain });

describe('what the index holds', () => {
  it('is walked once, and a sidecar edited on disk is listed only after a rescan', async () => {
    const root = await folder();
    const file = await put(root, 'textures/brick.png', 'bytes', 'tex-brick');
    const index = indexOf(root);
    const [before] = (await held(index)).assets;

    await writeFile(`${file}${ASSET_META_SUFFIX}`, sidecarText('tex-brick', 'texture', { anisotropy: 8 }), 'utf8');
    expect((await held(index)).assets[0]).toBe(before);

    expect((await index.rescan()).manifest.assets[0]?.settings).toMatchObject({ anisotropy: 8 });
    await expectAsOnDisk(root, await held(index));
  });

  it('keeps the entry object of an asset nothing changed, moved ones included once a look has read them again', async () => {
    const root = await folder();
    for (const name of ['a', 'b']) await put(root, `textures/${name}.png`);
    const index = indexOf(root);
    const first = await held(index);

    await put(root, 'textures/c.png');
    const second = (await index.rescan()).manifest;
    expect(paths(second)).toEqual(['assets/textures/a.png', 'assets/textures/b.png', 'assets/textures/c.png']);
    for (const path of ['assets/textures/a.png', 'assets/textures/b.png']) expect(at(second, path)).toBe(at(first, path));

    await index.change(() => renameAssetFolder(root, 'textures', 'walls'));
    const moved = at(await held(index), 'assets/walls/a.png');
    expect(at((await index.rescan()).manifest, 'assets/walls/a.png')).toBe(moved);
    expect(at((await index.rescan()).manifest, 'assets/walls/a.png')).toBe(moved);
  });

  it('leaves out a link to nothing, and goes on past it', async () => {
    const root = await folder();
    await put(root, 'textures/brick.png');
    await symlink(join(root, 'gone.png'), join(root, ASSETS_DIR, 'textures', 'linked.png'));

    expect(paths(await held(indexOf(root)))).toEqual(['assets/textures/brick.png']);
  });

  it('serves everyone who asks for a look still waiting with that one', async () => {
    const root = await folder();
    const index = indexOf(root);
    await held(index);
    const [one, other] = [index.rescan(), index.rescan()];
    expect(one).toBe(other);
    await one;
    expect(index.rescan()).not.toBe(one);
  });
});

describe('the one queue of what writes in assets/', () => {
  it('keeps every id across a folder’s rename and an import with a look asked in the middle of each', async () => {
    const root = await folder();
    for (let at = 0; at < 20; at += 1) await put(root, `textures/t${at}.png`);
    const index = indexOf(root);
    const ids = new Map((await held(index)).assets.map((asset) => [asset.name, asset.id]));

    // A move is two renames: a look between them took the sidecar for an orphan.
    let looked: Promise<AssetState> | null = null;
    await index.change(async () => {
      const file = join(root, ASSETS_DIR, 'textures', 't0.png');
      await mkdir(join(root, ASSETS_DIR, 'walls'));
      await rename(file, join(root, ASSETS_DIR, 'walls', 't0.png'));
      looked = index.rescan();
      await new Promise((done) => setTimeout(done, 20));
      await rename(`${file}${ASSET_META_SUFFIX}`, join(root, ASSETS_DIR, 'walls', `t0.png${ASSET_META_SUFFIX}`));
      return { ...emptyAssetChange(), moved: [{ from: 'assets/textures/t0.png', to: 'assets/walls/t0.png' }], addedFolders: ['walls'] };
    });
    await looked;
    const imported = await index.write(async () => {
      // As an import does: the sidecar, then the file it names.
      const file = join(root, ASSETS_DIR, 'textures', 'new.png');
      await writeFile(`${file}${ASSET_META_SUFFIX}`, sidecarText('tex-new', 'texture'), 'utf8');
      looked = index.rescan();
      await new Promise((done) => setTimeout(done, 20));
      await writeFile(file, 'bytes');
      return 'tex-new';
    });
    await looked;

    const after = await held(index);
    for (const [name, id] of ids) expect(after.assets.find((asset) => asset.name === name)?.id).toBe(id);
    expect(at(after, 'assets/textures/new.png').id).toBe(imported);
    await expectAsOnDisk(root, after);
  });

  it('holds two changes asked at once', async () => {
    const root = await folder();
    for (const name of ['a', 'b']) await put(root, `textures/${name}.png`);
    const index = indexOf(root);
    await held(index);

    await Promise.all([
      index.change(() => moveAsset(registries, root, 'assets/textures/a.png', 'props')),
      index.change(() => moveAsset(registries, root, 'assets/textures/b.png', 'walls')),
    ]);

    const manifest = await held(index);
    expect(paths(manifest)).toEqual(['assets/props/a.png', 'assets/walls/b.png']);
    expect(manifest.folders).toEqual(['props', 'walls']);
    await expectAsOnDisk(root, manifest);
  });

  it('holds what a change did before it threw, and the changes after it', async () => {
    const root = await folder();
    await put(root, 'textures/a.png');
    const index = indexOf(root);
    await held(index);

    const failing = index.change(async () => {
      await rm(join(root, ASSETS_DIR, 'textures', 'a.png'));
      await put(root, 'textures/half.png');
      throw new Error('half-way');
    });
    const next = index.change(() => moveAsset(registries, root, 'assets/textures/half.png', 'props'));

    await expect(failing).rejects.toThrow('half-way');
    await next;
    const manifest = await held(index);
    expect(paths(manifest)).toEqual(['assets/props/half.png']);
    await expectAsOnDisk(root, manifest);
  });

  it('keeps a refused sidecar’s place in step with its file', async () => {
    const root = await folder();
    const file = await put(root, 'textures/old.png');
    await writeFile(`${file}${ASSET_META_SUFFIX}`, '{ "version": 1 }', 'utf8');
    const index = indexOf(root);
    expect((await held(index)).refused).toHaveLength(1);

    await index.change(() => renameAssetFolder(root, 'textures', 'walls'));
    const manifest = await held(index);
    expect(manifest.refused.map((refused) => refused.path)).toEqual(['assets/walls/old.png.meta.json']);
    await expectAsOnDisk(root, manifest);
  });
});

describe('an asset’s copy, made out of the queue', () => {
  it('holds a big texture dropped in back until it is there, and a document saved meanwhile waits for none of it', async () => {
    const root = await folder();
    const index = indexOf(root);
    const id = createAssetId();
    await index.change(() => createDocument(registries, root, 'sample.tuning', 'Slow', tuningText(0.25), id));
    await put(root, 'textures/sky.png', await big());

    const listed = (await index.rescan()).manifest;
    expect(paths(listed)).toEqual(['assets/tunings/Slow.tuning.json']);

    await index.change(() => saveDocument(registries, root, 'sample.tuning', 'assets/tunings/Slow.tuning.json', tuningText(0.75)));
    const saved = await index.snapshot();
    expect(paths(saved.manifest)).toEqual(['assets/tunings/Slow.tuning.json']);
    expect(saved.documents['sample.tuning']).toEqual({ [id]: tuningText(0.75) });

    const settled = (await index.settled()).manifest;
    const sky = at(settled, 'assets/textures/sky.png');
    expect(sky.importedPath).toBe(importedAssetPath(sky.id, sky.hash, '2048', '.png'));
    await expectAsOnDisk(root, settled);
  });

  it('keeps the entry an asset had until the copy its new settings ask for is there, which the change waits for', async () => {
    const root = await folder();
    await put(root, 'textures/sky.png', await big());
    const index = indexOf(root);
    const before = at(await held(index), 'assets/textures/sky.png');

    const applying = index.change(() => applyAssetSettings(registries, root, before.path, { ...textureKind.create(), maxSize: 512 }));
    await index.rescan();
    expect(at(await held(index), before.path)).toBe(before);

    await applying;
    const after = at(await held(index), before.path);
    expect(after).toMatchObject({ settings: { maxSize: 512 }, importedPath: importedAssetPath(before.id, before.hash, '512', '.png') });
  });

  it('is made for an asset moved while it was being made, where it now is', async () => {
    const root = await folder();
    const index = indexOf(root);
    await held(index);
    await put(root, 'textures/sky.png', await big());
    await index.rescan();

    await index.change(() => renameAssetFolder(root, 'textures', 'skies'));
    const settled = (await index.settled()).manifest;
    expect(paths(settled)).toEqual(['assets/skies/sky.png']);
    expect(at(settled, 'assets/skies/sky.png').importedPath).not.toBeNull();
    await expectAsOnDisk(root, settled);
  });

  it('that cannot be made leaves its asset listed with its source, and holds nothing else back', async () => {
    const root = await folder();
    const index = indexOf(root);
    await held(index);
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await put(root, 'textures/barred.png', await big(), 'tex-barred');
    await put(root, 'textures/sky.png', await big());
    // A file where the folder of its copies goes.
    await mkdir(join(root, CACHE_DIR, 'imported'), { recursive: true });
    await writeFile(join(root, CACHE_DIR, 'imported', 'tex-barred'), '');

    const settled = (await index.settled()).manifest;
    expect(at(settled, 'assets/textures/barred.png').importedPath).toBeNull();
    expect(at(settled, 'assets/textures/sky.png').importedPath).not.toBeNull();
    expect(warned).toHaveBeenCalledWith(expect.stringContaining('assets/textures/barred.png'), expect.anything());

    // Not asked for again by a look that finds the file as it was.
    warned.mockClear();
    await index.settled();
    expect(warned).not.toHaveBeenCalled();
  });
});
