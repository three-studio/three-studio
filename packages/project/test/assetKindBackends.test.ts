import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { ASSET_META_SUFFIX, CACHE_DIR, activateCore, audioKind, importedAssetPath, textureKind } from '@three-studio/core';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashFile } from '../src/assets/assetFiles';
import { atomicWrite } from '../src/atomicWrite';
import { createBackendRegistries } from '../src/backend/registries';
import type { AssetKindBackend, ProjectRegistries } from '../src/kinds/kindBackend';
import { assetsFolder, openAssets, sidecarOf, write, writeAsset } from './assetsFolder';
import { builtInRegistries } from './registries';

/*
 * What the open project asks of a kind beyond its definition: what a file's
 * bytes say of its settings, and the copy it is loaded through. The project
 * names, writes and remembers; a kind's part is given files and settings, and
 * one that throws takes nothing with it.
 */

vi.mock('../src/atomicWrite', { spy: true });
afterEach(() => vi.restoreAllMocks());

/** A photograph past a Max size of 256, of one colour. */
const photograph = (background: string): Promise<Buffer> =>
  sharp({ create: { width: 512, height: 512, channels: 3, background } }).jpeg().toBuffer();

/** The same photograph saying it is an Ultra HDR image, as Android writes it: in an XMP segment, first in the file. */
function ultraHdr(jpeg: Buffer): Buffer {
  const xmp = Buffer.from('http://ns.adobe.com/xap/1.0/\0<rdf:Description hdrgm:Version="1.0"/>', 'latin1');
  const marker = Buffer.from([0xff, 0xe1, 0, 0]);
  marker.writeUInt16BE(xmp.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), marker, xmp, jpeg.subarray(2)]);
}

/** Core's registries with one part and no other: a texture's. */
function withTexturePart(part: Omit<AssetKindBackend, 'id'>): ProjectRegistries {
  const registries = createBackendRegistries();
  activateCore(registries);
  registries.assetKindBackends.register({ id: 'texture', ...part });
  return registries;
}

describe("what a file's bytes say", () => {
  it('is asked again of a JPEG replaced by an Ultra HDR one, which has no copy, and back', async () => {
    const root = await assetsFolder();
    const file = await writeAsset(root, 'textures/sky.jpg', await photograph('#ff0000'), 'tex-sky', 'texture', { maxSize: 256 });
    const { index, told, at } = await openAssets(builtInRegistries(), root);
    const before = await at('textures/sky.jpg');
    const copyOf = (hash: string): string => importedAssetPath('tex-sky', hash, '256', '.jpg');
    expect(before).toMatchObject({ settings: { encoding: 'sdr' }, importedPath: copyOf(before.hash) });

    vi.mocked(atomicWrite).mockClear();
    await write(root, 'textures/sky.jpg', ultraHdr(await photograph('#ff0000')));
    await index.settled();

    const hash = await hashFile(file);
    const settings = { ...before.settings, encoding: 'ultrahdr' };
    expect(await at('textures/sky.jpg')).toMatchObject({ id: before.id, hash, settings, importedPath: null });
    expect(await sidecarOf(file)).toMatchObject({ id: before.id, hash, settings });
    // One write, one delta: told its hash first, a window would hand the new file to the old one's loader.
    expect(vi.mocked(atomicWrite).mock.calls.filter(([target]) => target === `${file}${ASSET_META_SUFFIX}`)).toHaveLength(1);
    expect(told).toHaveLength(1);

    await write(root, 'textures/sky.jpg', await photograph('#0000ff'));
    await index.settled();
    expect(await at('textures/sky.jpg')).toMatchObject({
      id: before.id,
      settings: before.settings,
      importedPath: copyOf(await hashFile(file)),
    });
  });

  it('is unknown of a clip replaced: its length was the old file’s, its gain is the author’s', async () => {
    const root = await assetsFolder();
    const facts = { seconds: 1.5, channels: 2, sampleRate: 44_100 };
    const file = await writeAsset(root, 'audio/step.mp3', 'a step', 'clip-step', 'audio', { gain: 0.5, facts });
    const { index, at } = await openAssets(builtInRegistries(), root);
    expect((await at('audio/step.mp3')).settings).toMatchObject({ gain: 0.5, facts });

    await write(root, 'audio/step.mp3', 'another step');
    await index.settled();

    expect((await at('audio/step.mp3')).settings).toEqual({ ...audioKind.create(), gain: 0.5 });
    expect(await sidecarOf(file)).toMatchObject({ hash: await hashFile(file), settings: { gain: 0.5, facts: null } });
  });
});

describe('the copy a kind asks for', () => {
  it('is dropped when its source was replaced while it was made, and asked for again at the next look', async () => {
    const root = await assetsFolder();
    let replaced = false;
    const registries = withTexturePart({
      copy: {
        variant: async () => 'small',
        make: async (file) => {
          if (!replaced) await write(root, 'textures/brick.png', 'the new one');
          replaced = true;
          return Buffer.from(`copy of ${await readFile(file, 'utf8')}`);
        },
      },
    });
    const file = await write(root, 'textures/brick.png', 'the old one');
    const { index, at } = await openAssets(registries, root);

    // Kept, the new file's copy would be named by the old one's hash, and drawn for it if it ever came back.
    const before = await at('textures/brick.png');
    expect(before.importedPath).toBeNull();
    await expect(stat(join(root, CACHE_DIR, 'imported', before.id))).rejects.toThrow('ENOENT');

    await index.settled();
    const { hash, importedPath } = await at('textures/brick.png');
    expect(hash).toBe(await hashFile(file));
    expect(importedPath).toBe(importedAssetPath(before.id, hash, 'small', '.png'));
    expect(await readFile(join(root, importedPath ?? ''), 'utf8')).toBe('copy of the new one');
  });
});

describe("a kind's part", () => {
  it('that throws leaves its asset its settings and its source, and is said in the log', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const thrown = async (): Promise<never> => {
      throw new Error('a defect');
    };
    for (const part of [
      { settle: thrown },
      { copy: { variant: thrown, make: async () => null } },
      { copy: { variant: async () => 'small', make: thrown } },
    ]) {
      const root = await assetsFolder();
      await write(root, 'textures/brick.png', 'pixels');
      const { at } = await openAssets(withTexturePart(part), root);

      expect(await at('textures/brick.png')).toMatchObject({ settings: textureKind.create(), importedPath: null });
      expect(warned).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/"texture".*brick\.png/), expect.any(Error));
      warned.mockClear();
    }
  });

  it('is one: another for its kind is refused, by name', () => {
    expect(() => builtInRegistries().assetKindBackends.register({ id: 'texture' })).toThrow(
      'The asset kind backend "texture" is already registered.',
    );
  });
});
