import { access, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  ASSETS_DIR,
  ASSET_META_SUFFIX,
  ASSET_META_VERSION,
  CACHE_DIR,
  importedAssetPath,
  textureKind,
} from '@three-studio/core';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyAssetSettings, scanAssets } from '../src/assets/assetScan';
import { imageSize } from '../src/images/textureProcessing';
import { builtInRegistries, sidecarText } from './registries';

const registries = builtInRegistries();

/*
 * The scan reads every sidecar strictly and writes none it cannot read: one
 * refused is named with why, its asset left out, and both files stay as they
 * were found; a kind no part of this build registers is not this build's to
 * judge, so its files stay too. Only a sidecar whose file is gone goes.
 */

async function project(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'studio-scan-'));
  await mkdir(join(root, ASSETS_DIR, 'textures'), { recursive: true });
  return root;
}

/** Puts a file and, when given, its sidecar's text. */
async function put(root: string, path: string, sidecar?: string): Promise<string> {
  const file = join(root, ASSETS_DIR, path);
  await writeFile(file, 'bytes', 'utf8');
  if (sidecar !== undefined) await writeFile(`${file}${ASSET_META_SUFFIX}`, sidecar, 'utf8');
  return file;
}

async function exists(file: string): Promise<boolean> {
  return access(file).then(
    () => true,
    () => false,
  );
}

const texture = (settings: Readonly<Record<string, unknown>> = {}): string => sidecarText('tex-brick', 'texture', settings);

describe('a sidecar this build refuses', () => {
  it('is named with why, its asset left out, and the files left as found scan after scan', async () => {
    const cases = [
      { sidecar: JSON.stringify({ ...JSON.parse(texture()), version: 3 }), faults: ['version'] },
      { sidecar: JSON.stringify({ ...JSON.parse(texture()), kindVersion: textureKind.version + 1 }), faults: ['kindVersion'] },
      { sidecar: texture({ anisotropy: 'lots' }), faults: ['settings.anisotropy'] },
      { sidecar: '{ "version": ', faults: [''] },
    ];
    for (const { sidecar, faults } of cases) {
      const root = await project();
      const file = await put(root, 'textures/brick.png', sidecar);

      for (let scan = 0; scan < 2; scan += 1) {
        const manifest = await scanAssets(registries, root);
        expect(manifest.assets).toEqual([]);
        expect(manifest.refused.map((refused) => refused.path)).toEqual(['assets/textures/brick.png.meta.json']);
        expect(manifest.refused[0]?.diagnostics.map((fault) => fault.path.join('.'))).toEqual(faults);
      }
      expect(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8')).toBe(sidecar);
      expect(await readFile(file, 'utf8')).toBe('bytes');
    }
  });

  it('says what it found and what this build reads', async () => {
    const root = await project();
    await put(root, 'textures/brick.png', JSON.stringify({ ...JSON.parse(texture()), version: 3 }));
    const [refused] = (await scanAssets(registries, root)).refused;
    expect(refused?.diagnostics[0]?.message).toContain(String(ASSET_META_VERSION));
  });
});

describe('a kind no part of this build registers', () => {
  const note = JSON.stringify({
    version: ASSET_META_VERSION,
    id: 'note-1',
    kind: 'probe.note',
    kindVersion: 1,
    importedAt: 1,
    hash: 'h',
    settings: { kind: 'probe.note', level: 3 },
  });

  it('keeps a file no importer claims and its sidecar byte for byte, unlisted', async () => {
    const root = await project();
    const file = await put(root, 'hello.probe-note.json', note);

    for (let scan = 0; scan < 2; scan += 1) {
      const manifest = await scanAssets(registries, root);
      expect(manifest.assets).toEqual([]);
      expect(manifest.refused).toEqual([]);
    }
    expect(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8')).toBe(note);
    expect(await readFile(file, 'utf8')).toBe('bytes');
  });

  it('keeps a sidecar naming it beside a file a kernel importer claims', async () => {
    const root = await project();
    const file = await put(root, 'textures/note.png', note);

    const manifest = await scanAssets(registries, root);
    expect(manifest.assets).toEqual([]);
    expect(manifest.refused).toEqual([]);
    expect(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8')).toBe(note);
  });
});

describe('what the scan still writes and deletes', () => {
  it('deletes a sidecar whose file is gone', async () => {
    const root = await project();
    const file = await put(root, 'textures/brick.png', texture());
    await rm(file);

    expect((await scanAssets(registries, root)).assets).toEqual([]);
    expect(await exists(`${file}${ASSET_META_SUFFIX}`)).toBe(false);
  });

  it('adopts a new file, writing its sidecar once', async () => {
    const root = await project();
    const file = await put(root, 'textures/brick.png');

    const [first] = (await scanAssets(registries, root)).assets;
    expect(first).toMatchObject({ kind: 'texture', path: 'assets/textures/brick.png', settings: { kind: 'texture' } });
    const written = await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8');
    expect((await scanAssets(registries, root)).assets[0]?.id).toBe(first?.id);
    expect(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8')).toBe(written);
  });
});

describe('the copy a texture is drawn through', () => {
  afterEach(() => {
    vi.doUnmock('sharp');
    vi.restoreAllMocks();
  });

  /** A strip of one colour: 8192 pixels wide, a few kilobytes on disk. */
  const strip = (format: 'png' | 'jpeg' = 'png'): Promise<Buffer> =>
    sharp({ create: { width: 8192, height: 64, channels: 3, background: '#c87828' } }).toFormat(format).toBuffer();

  /** When every image here was last written: a whole second, which every disk keeps as it was given. */
  const WRITTEN = 1_700_000_000;

  /** Puts an image under `textures/`, and its sidecar as an import writes it. */
  async function putImage(root: string, name: string, bytes: Buffer, settings: Readonly<Record<string, unknown>>): Promise<string> {
    const file = join(root, ASSETS_DIR, 'textures', name);
    await writeFile(file, bytes);
    await utimes(file, WRITTEN, WRITTEN);
    await writeFile(`${file}${ASSET_META_SUFFIX}`, sidecarText(name, 'texture', settings), 'utf8');
    return file;
  }

  /** Other bytes in a file whose stamp still says nothing changed: read again, it would be no image. */
  async function garble(file: string): Promise<void> {
    await writeFile(file, Buffer.alloc((await stat(file)).size));
    await utimes(file, WRITTEN, WRITTEN);
  }

  /** Each texture's copy, in the order of their names: a folder is read in the disk's. */
  const copies = async (root: string): Promise<(string | null)[]> =>
    (await scanAssets(registries, root)).assets
      .sort((a, b) => (a.path < b.path ? -1 : 1))
      .map((asset) => asset.importedPath);

  it('is made at its Max size, whatever the file weighs', async () => {
    const root = await project();
    await putImage(root, 'brick.png', await strip(), { maxSize: 512 });

    const [copy] = await copies(root);
    expect(copy).toBe(importedAssetPath('brick.png', 'h', '512', '.png'));
    expect(await imageSize(join(root, copy ?? ''))).toEqual({ width: 512, height: 4 });
  });

  it('is not made for an image under its Max size, which leaves nothing in the cache', async () => {
    const root = await project();
    await putImage(root, 'brick.png', await strip(), { maxSize: 8192 });

    expect(await copies(root)).toEqual([null]);
    expect(await exists(join(root, CACHE_DIR, 'imported'))).toBe(false);
  });

  it('is not made for an Ultra HDR image, whose gain map it would lose', async () => {
    const root = await project();
    await putImage(root, 'sky.jpg', await strip('jpeg'), { maxSize: 512, encoding: 'ultrahdr' });

    expect(await copies(root)).toEqual([null]);
    expect(await exists(join(root, CACHE_DIR, 'imported'))).toBe(false);
  });

  it('is not made where sharp does not load: the project opens, and an install that works makes it', async () => {
    const root = await project();
    await putImage(root, 'brick.png', await strip(), { maxSize: 512 });
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.doMock('sharp', () => {
      throw new Error('no binary for this machine');
    });

    expect(await copies(root)).toEqual([null]);
    expect(warned).toHaveBeenCalledWith(expect.stringContaining('assets/textures/brick.png'), expect.anything());

    vi.doUnmock('sharp');
    expect(await copies(root)).toEqual([importedAssetPath('brick.png', 'h', '512', '.png')]);
  });

  it('is made again when the one there is an older pipeline’s', async () => {
    const root = await project();
    await putImage(root, 'brick.png', await strip(), { maxSize: 512 });
    const current = importedAssetPath('brick.png', 'h', '512', '.png');
    const older = join(root, current.replace(/-v\d+/, '-v5'));
    await mkdir(dirname(older), { recursive: true });
    await writeFile(older, 'made by Chromium');

    expect(await copies(root)).toEqual([current]);
  });

  it('is found again with no image opened, and still after another texture’s settings were applied', async () => {
    const root = await project();
    const brick = await putImage(root, 'brick.png', await strip(), { maxSize: 512 });
    await putImage(root, 'wood.png', await strip(), { maxSize: 512 });
    const made = await copies(root);
    expect(made).toEqual(['brick.png', 'wood.png'].map((name) => importedAssetPath(name, 'h', '512', '.png')));

    await garble(brick);
    expect(await copies(root)).toEqual(made);

    const wood = await applyAssetSettings(registries, root, 'assets/textures/wood.png', { ...textureKind.create(), maxSize: 256 });
    expect(wood.importedPath).toBe(importedAssetPath('wood.png', 'h', '256', '.png'));
    expect(await copies(root)).toEqual([made[0], wood.importedPath]);
  });
});
