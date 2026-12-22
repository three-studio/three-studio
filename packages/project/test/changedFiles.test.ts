import { cp, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  ASSETS_DIR,
  ASSET_META_SUFFIX,
  CACHE_DIR,
  assertDefined,
  importedAssetPath,
  isRecord,
  textureKind,
  type AssetDelta,
  type AssetEntry,
} from '@three-studio/core';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { hashFile } from '../src/assets/assetFiles';
import { createAssetIndex, type AssetIndex } from '../src/assets/assetIndex';
import { renameAssetFolder } from '../src/assets/assetMutations';
import { applyAssetSettings } from '../src/assets/assetScan';
import { builtInRegistries, sidecarText } from './registries';

/*
 * A file changed outside the editor: a texture repainted, a model exported
 * again over its file. Its sidecar carries its hash, and its scaled copy the
 * hash in its name; what was read of it was kept by its sidecar's stamp alone,
 * which such a change leaves standing, so the old copy went on being drawn,
 * after a restart too.
 */

const registries = builtInRegistries();

async function folder(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'studio-changed-files-'));
  await mkdir(join(root, ASSETS_DIR), { recursive: true });
  return root;
}

interface Opened {
  readonly index: AssetIndex;
  readonly told: AssetDelta[];
  /** The asset at a path under `assets/`, as the index holds it. */
  at(path: string): Promise<AssetEntry>;
}

/** The folder as a project opened on it reads it, and what it tells after its first look. */
async function open(root: string): Promise<Opened> {
  const told: AssetDelta[] = [];
  const index = createAssetIndex({ registries, projectPath: root, onChanged: (delta) => void told.push(delta) });
  await index.snapshot();
  return {
    index,
    told,
    at: async (path) =>
      assertDefined((await index.snapshot()).manifest.assets.find((asset) => asset.path === `${ASSETS_DIR}/${path}`), path),
  };
}

/** Moves a file's time on by a second: two writes of a test may fall within one tick of the clock. */
async function touch(file: string, from?: number): Promise<void> {
  const seconds = (from ?? (await stat(file)).mtimeMs) / 1000 + 1;
  await utimes(file, seconds, seconds);
}

/** Writes a file under `assets/`, a second after the one it replaces. */
async function write(root: string, path: string, bytes: string | Buffer): Promise<string> {
  const file = join(root, ASSETS_DIR, path);
  await mkdir(dirname(file), { recursive: true });
  const replaced = await stat(file).catch(() => null);
  await writeFile(file, bytes);
  await touch(file, replaced?.mtimeMs);
  return file;
}

/** An image past a Max size of 256, of one colour. */
const image = (background: string): Promise<Buffer> =>
  sharp({ create: { width: 512, height: 512, channels: 3, background } }).png().toBuffer();
const CAPPED = { maxSize: 256 };

const sidecarOf = async (file: string): Promise<Record<string, unknown>> => {
  const read: unknown = JSON.parse(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8'));
  if (!isRecord(read)) throw new Error(`${file} has no sidecar`);
  return read;
};

/** A texture of its own colour, capped, opened once so that it has its copy. */
async function painted(root: string): Promise<{ file: string; before: AssetEntry }> {
  const file = await write(root, 'textures/brick.png', await image('#ff0000'));
  await writeFile(
    `${file}${ASSET_META_SUFFIX}`,
    JSON.stringify({ ...JSON.parse(sidecarText('tex-brick', 'texture', CAPPED)), hash: await hashFile(file) }),
    'utf8',
  );
  return { file, before: await (await open(root)).at('textures/brick.png') };
}

/** What a repainted texture is, whoever looks: its id kept, its hash and its copy the new file's. */
async function expectRepainted(root: string, file: string, before: AssetEntry, after: AssetEntry): Promise<void> {
  const hash = await hashFile(file);
  expect(hash).not.toBe(before.hash);
  expect(after).toMatchObject({ id: before.id, hash, importedPath: importedAssetPath(before.id, hash, '256', '.png') });
  expect(await sidecarOf(file)).toMatchObject({ id: before.id, hash, settings: before.settings });
  const copy = await sharp(await readFile(join(root, assertDefined(after.importedPath ?? undefined, 'its copy')))).stats();
  expect(copy.channels.map((channel) => Math.round(channel.mean))).toEqual([0, 0, 255]);
}

describe('a file changed on disk', () => {
  it('takes its sidecar and its copy with it, told once and loaded again, its id kept', async () => {
    const root = await folder();
    const { file, before } = await painted(root);
    const { index, told, at } = await open(root);

    await write(root, 'textures/brick.png', await image('#0000ff'));
    await index.settled();

    const after = await at('textures/brick.png');
    await expectRepainted(root, file, before, after);
    // Once, when its copy is there: before it, a window would load the source.
    expect(told.map(({ entries, reloaded }) => ({ entries, reloaded }))).toEqual([{ entries: [after], reloaded: [before.id] }]);
    await index.settled();
    expect(told).toHaveLength(1);
  });

  it('is seen by the next opening when the project was closed', async () => {
    const root = await folder();
    const { file, before } = await painted(root);

    await write(root, 'textures/brick.png', await image('#0000ff'));

    await expectRepainted(root, file, before, await (await open(root)).at('textures/brick.png'));
  });

  /*
   * A sidecar the editor writes has a stamp nothing was kept under. Taken as one
   * read for the first time, it would be believed about a file it was not written
   * beside, and the old copy drawn for good.
   */
  it('is seen when the editor wrote its sidecar since, its settings applied before anyone looked', async () => {
    const root = await folder();
    const { file, before } = await painted(root);
    const { index, at } = await open(root);

    await write(root, 'textures/brick.png', await image('#0000ff'));
    const settings = { ...textureKind.create(), ...CAPPED, anisotropy: 8 };
    await index.change(() => applyAssetSettings(registries, root, before.path, settings));

    await expectRepainted(root, file, { ...before, settings }, await at('textures/brick.png'));
  });

  it('is seen when the editor moved it since, before anyone looked', async () => {
    const root = await folder();
    const { before } = await painted(root);
    const { index, at } = await open(root);

    await index.change(() => renameAssetFolder(root, 'textures', 'walls'));
    const file = await write(root, 'walls/brick.png', await image('#0000ff'));
    await index.settled();

    await expectRepainted(root, file, before, await at('walls/brick.png'));
  });

  it('is loaded again when only its time moved, its sidecar left alone', async () => {
    const root = await folder();
    const { file, before } = await painted(root);
    const { index, told } = await open(root);
    const sidecar = await stat(`${file}${ASSET_META_SUFFIX}`);

    await touch(file);
    await index.settled();

    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ entries: [{ id: before.id, hash: before.hash, importedPath: before.importedPath }], reloaded: [before.id] });
    expect((await stat(`${file}${ASSET_META_SUFFIX}`)).mtimeMs).toBe(sidecar.mtimeMs);
  });

  // A checkout writes every file at once, each with its sidecar: hashing them
  // would read the whole project.
  it('is not looked for in a folder never opened here, nor where a pull brought both files', async () => {
    const root = await folder();
    const file = await write(root, 'textures/brick.png', 'pixels');
    await writeFile(`${file}${ASSET_META_SUFFIX}`, sidecarText('tex-brick', 'texture'), 'utf8');
    const { index, at } = await open(root);
    expect((await at('textures/brick.png')).hash).toBe('h');

    const clone = await folder();
    await cp(join(root, ASSETS_DIR), join(clone, ASSETS_DIR), { recursive: true });
    expect((await (await open(clone)).at('textures/brick.png')).hash).toBe('h');

    await write(root, 'textures/brick.png', 'other pixels');
    await writeFile(`${file}${ASSET_META_SUFFIX}`, sidecarText('tex-brick', 'texture').replace('"hash":"h"', '"hash":"pulled"'), 'utf8');
    await index.rescan();
    expect((await at('textures/brick.png')).hash).toBe('pulled');
  });

  it('beside a sidecar this build refuses is left, the sidecar with it', async () => {
    const root = await folder();
    const file = await write(root, 'textures/brick.png', 'pixels');
    const text = sidecarText('tex-brick', 'texture', { anisotropy: 'lots' });
    await writeFile(`${file}${ASSET_META_SUFFIX}`, text, 'utf8');
    const { index } = await open(root);

    await write(root, 'textures/brick.png', 'other pixels');
    expect((await index.rescan()).manifest.refused).toHaveLength(1);
    expect(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8')).toBe(text);
  });

  it('is believed as its sidecar says it once .studio is gone: nothing else knew the file', async () => {
    const root = await folder();
    const { file, before } = await painted(root);
    await rm(join(root, CACHE_DIR), { recursive: true });
    await touch(file);

    expect(await (await open(root)).at('textures/brick.png')).toMatchObject({ id: before.id, hash: before.hash });
  });
});

/*
 * A glTF and an OBJ load the images beside them by their own references: a
 * texture repainted there changes nothing of the model's file, and the model
 * went on drawing the old one.
 */
describe('a texture repainted beside a model', () => {
  const TEXTURE = 'models/pack/maps/wood.png';

  /** A glTF, an OBJ and a GLB, the first two drawing one image, each asset by its path. */
  async function pack(root: string): Promise<Opened> {
    await write(root, TEXTURE, 'planks');
    await write(root, 'models/pack/other.png', 'other');
    await write(root, 'models/pack/Chair.gltf', JSON.stringify({ asset: { version: '2.0' }, images: [{ uri: 'maps/wood.png' }] }));
    await write(root, 'models/pack/Table.obj', 'mtllib Table.mtl\n');
    await write(root, 'models/pack/Table.mtl', 'newmtl wood\nmap_Kd maps/wood.png\n');
    await write(root, 'models/pack/Lamp.glb', 'whole');
    // One that names it from a folder it is not under cannot: nothing is asked of it.
    await write(root, 'props/Far.gltf', JSON.stringify({ asset: { version: '2.0' }, images: [{ uri: 'wood.png' }] }));
    return open(root);
  }

  it('is drawn by those that name it, and by no other', async () => {
    const root = await folder();
    const { index, told, at } = await pack(root);

    await write(root, TEXTURE, 'repainted');
    await index.rescan();

    const reloaded = new Set(assertDefined(told[0], 'the delta').reloaded);
    expect(reloaded).toEqual(
      new Set(await Promise.all([TEXTURE, 'models/pack/Chair.gltf', 'models/pack/Table.obj'].map(async (path) => (await at(path)).id))),
    );
    // Told with nothing of theirs but that: their files are as they were.
    expect(told[0]?.entries.map((entry) => entry.path)).toEqual([`${ASSETS_DIR}/${TEXTURE}`]);

    await index.rescan();
    expect(told).toHaveLength(1);
  });

  it('is drawn once, however many looks its own copy takes to be made', async () => {
    const root = await folder();
    const { index, told, at } = await pack(root);
    const chair = (await at('models/pack/Chair.gltf')).id;
    await index.change(() =>
      applyAssetSettings(registries, root, `${ASSETS_DIR}/${TEXTURE}`, { ...textureKind.create(), ...CAPPED }),
    );
    told.length = 0;

    await write(root, TEXTURE, await image('#0000ff'));
    // The second look finds the copy still being made.
    await Promise.all([index.rescan(), index.rescan().then(() => index.rescan())]);
    await index.settled();

    expect(told.filter(({ reloaded }) => reloaded.includes(chair))).toHaveLength(1);
    expect(told.filter(({ entries }) => entries.length > 0)).toHaveLength(1);
  });

  /*
   * A copy is on the disk before its asset is held: that takes a turn of its
   * own, behind whatever the queue has. A look in between finds nothing missing,
   * and took the file for one just repainted.
   */
  it('is drawn once when a look finds its copy made, and its asset not held yet', async () => {
    const root = await folder();
    const { index, told, at } = await pack(root);
    const [texture, chair] = [(await at(TEXTURE)).id, (await at('models/pack/Chair.gltf')).id];
    await index.change(() =>
      applyAssetSettings(registries, root, `${ASSETS_DIR}/${TEXTURE}`, { ...textureKind.create(), ...CAPPED }),
    );
    told.length = 0;

    const file = await write(root, TEXTURE, await image('#0000ff'));
    const copy = join(root, importedAssetPath(texture, await hashFile(file), '256', '.png'));
    await index.rescan();
    // Both queued before the copy can be there: the look comes right behind it, and ahead of its asset.
    await Promise.all([index.write(() => vi.waitFor(() => stat(copy), { timeout: 4_000 })), index.rescan()]);
    await index.settled();

    expect(told.filter(({ reloaded }) => reloaded.includes(chair))).toHaveLength(1);
    expect(told.filter(({ entries }) => entries.length > 0)).toHaveLength(1);
  });

  it('that appears is drawn by the model that was missing it', async () => {
    const root = await folder();
    await write(root, 'models/Chair.gltf', JSON.stringify({ asset: { version: '2.0' }, images: [{ uri: 'wood.png' }] }));
    const { index, told, at } = await open(root);

    await write(root, 'models/wood.png', 'planks');
    await index.rescan();

    // The texture is new: nothing has loaded it that could load it again.
    expect(told[0]?.reloaded).toEqual([(await at('models/Chair.gltf')).id]);
  });
});
