import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ASSETS_DIR,
  ASSET_META_SUFFIX,
  CACHE_DIR,
  ENGINE_VERSION,
  SCENES_DIR,
  createEmptyScene,
  createSceneId,
  decodeScene,
  fixedId,
  serializeScene,
  isRecord,
  unwrap,
} from '@three-studio/core';
import { FileIndex } from '../src/projectIndex';
import { discoverScenes } from '../src/sceneScan';
import { describe, expect, it, vi } from 'vitest';
import { builtInRegistries } from './registries';
import { scanAssets } from './scan';

const registries = builtInRegistries();

/*
 * `.studio/*.index.json` remembers what a file held so the next walk does not
 * have to open it again. Everything below is about the one property that makes
 * that safe: the index is never a source of truth. It answers only for a file
 * whose mtime and size are exactly what they were when it was read, it declines
 * everything else, and it can be deleted at any moment without losing anything.
 *
 * The measurements that motivated it, on 3000 assets and 20 scenes of 3000
 * entities each (24 MB of scene JSON): `scanAssets` 391 ms with no index, 111 ms
 * warm, 120 ms after renaming one file; `discoverScenes` 78 ms and under 1 ms.
 * `assets:list` runs after every mutation, from fourteen places in the editor,
 * which is why the warm number is the one that matters.
 */

async function projectWith(assets: number, scenes: number): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'studio-index-'));
  await mkdir(join(root, SCENES_DIR), { recursive: true });
  await mkdir(join(root, ASSETS_DIR, 'textures'), { recursive: true });

  for (let i = 0; i < scenes; i++) {
    await writeFile(
      join(root, SCENES_DIR, `Level${i}.scene.json`),
      serializeScene(registries, createEmptyScene(`Level${i}`)),
      'utf8',
    );
  }
  for (let i = 0; i < assets; i++) {
    await writeFile(join(root, ASSETS_DIR, 'textures', `t${i}.png`), `pixels ${i}`, 'utf8');
  }
  return root;
}

/** Ids by asset name, which is what every scene in the project references. */
async function assetIds(root: string): Promise<Record<string, string>> {
  const manifest = await scanAssets(registries, root);
  return Object.fromEntries(manifest.assets.map((asset) => [asset.name, asset.id]));
}

function indexFile(root: string, name: string): string {
  return join(root, CACHE_DIR, name);
}

/** A JSON file's object, decoded rather than claimed. */
async function readRecord(file: string): Promise<Record<string, unknown>> {
  const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
  if (!isRecord(parsed)) throw new Error(`${file} holds no object`);
  return parsed;
}

/** An index's entries, by path. */
async function indexEntries(root: string, name: string): Promise<Record<string, unknown>> {
  const entries = (await readRecord(indexFile(root, name)))['entries'];
  if (!isRecord(entries)) throw new Error(`${name} holds no entries`);
  return entries;
}

/** Each entry of an index with its value passed through `change`. */
async function rewriteValues(root: string, name: string, builtBy: string, change: (value: Record<string, unknown>) => unknown): Promise<void> {
  const entries = Object.entries(await indexEntries(root, name)).map(([key, entry]) => [
    key,
    isRecord(entry) && isRecord(entry['v']) ? { ...entry, v: change(entry['v']) } : entry,
  ]);
  await writeFile(indexFile(root, name), JSON.stringify({ builtBy, entries: Object.fromEntries(entries) }), 'utf8');
}

/*
 * The open project looks at its assets more than once, through one index: each
 * look starts from what the last one saved, without reading the file again.
 */
describe('one index over two looks', () => {
  const STAMP = { mtimeMs: 1, size: 2 };
  const open = (root: string) => FileIndex.open(root, 'looks.index.json', 'test');

  it('answers the second from what the first saved, and lets go of what it did not ask for', async () => {
    const root = await projectWith(0, 0);
    const index = await open(root);
    index.put('kept', STAMP, 'one');
    index.put('gone', STAMP, 'two');
    await index.save();
    // Out of reach of the second look, which must not need it.
    await rm(indexFile(root, 'looks.index.json'));

    expect(index.reuse('kept', STAMP)).toBe('one');
    expect(index.reuse('kept', { ...STAMP, size: 3 })).toBeUndefined();
    await index.save();

    expect(index.reuse('gone', STAMP)).toBeUndefined();
    const reopened = await open(root);
    expect(reopened.reuse('kept', STAMP)).toBe('one');
    expect(reopened.reuse('gone', STAMP)).toBeUndefined();
  });

  it('says what a file last held once it has changed, and follows one renamed', async () => {
    const index = await open(await projectWith(0, 0));
    index.put('old', STAMP, 'one');
    index.move('old', 'new');
    index.move('never read', 'elsewhere');

    expect(index.last('new')).toBe('one');
    expect(index.reuse('new', STAMP)).toBe('one');
    expect([index.last('old'), index.last('elsewhere')]).toEqual([undefined, undefined]);
  });
});

/** Changes the sidecar's JSON in what the asset index holds of it. */
const ofMeta =
  (change: (meta: Record<string, unknown>) => unknown) =>
  (value: Record<string, unknown>): unknown => ({ ...value, meta: isRecord(value['meta']) ? change(value['meta']) : value['meta'] });

describe('an index that is never a source of truth', () => {
  it('gives the same answer warm as it did cold', async () => {
    const root = await projectWith(4, 3);

    const first = await scanAssets(registries, root);
    const second = await scanAssets(registries, root);
    expect(second).toEqual(first);

    const scenes = (await discoverScenes(root)).scenes;
    expect((await discoverScenes(root)).scenes).toEqual(scenes);
  });

  /*
   * The whole safety argument in one test. `.studio/` is declared disposable
   * and gitignored, so this is a thing people will actually do — and an id is
   * what every scene in the project references, so "rebuilds" has to mean the
   * same ids, not merely a manifest of the same shape.
   */
  it('rebuilds everything after .studio is deleted, losing nothing', async () => {
    const root = await projectWith(6, 3);
    const ids = await assetIds(root);
    const scenes = (await discoverScenes(root)).scenes;
    expect(Object.keys(ids)).toHaveLength(6);

    await rm(join(root, CACHE_DIR), { recursive: true, force: true });

    expect(await assetIds(root)).toEqual(ids);
    expect((await discoverScenes(root)).scenes).toEqual(scenes);
  });

  it('ignores an index it cannot parse, and writes a good one over it', async () => {
    const root = await projectWith(3, 2);
    const ids = await assetIds(root);

    await writeFile(indexFile(root, 'assets.index.json'), '{ "entries": ', 'utf8');
    await writeFile(indexFile(root, 'scenes.index.json'), 'not json at all', 'utf8');

    expect(await assetIds(root)).toEqual(ids);
    expect((await discoverScenes(root)).scenes.map((scene) => scene.name)).toEqual(['Level0', 'Level1']);
    // And it is usable again rather than left broken.
    expect(Object.keys(await indexEntries(root, 'assets.index.json'))).toHaveLength(3);
  });

  /*
   * An index another build wrote may hold its values in another shape, which
   * is why `builtBy` names the app version and the shape of what is cached.
   */
  it('throws away values another build computed', async () => {
    const root = await projectWith(2, 0);
    await scanAssets(registries, root);
    const past = fixedId('asset', 'an-id-from-the-past');

    // Poisoned, so that serving from it would be visible rather than plausible.
    await rewriteValues(root, 'assets.index.json', 'some-older-build:meta1', ofMeta((meta) => ({ ...meta, id: past })));

    const manifest = await scanAssets(registries, root);
    expect(manifest.assets.map((asset) => asset.id)).not.toContain(past);
  });

  /*
   * What the index holds for a sidecar is its JSON, decoded at each reuse as
   * the file would be: a value its kind refuses is refused from the cache as
   * from the disk, so a kind registered, gone or moved since judges it afresh.
   */
  it('decodes a cached sidecar each time it reuses it', async () => {
    const root = await projectWith(1, 0);
    await scanAssets(registries, root);
    const builtBy = (await readRecord(indexFile(root, 'assets.index.json')))['builtBy'];
    await rewriteValues(root, 'assets.index.json', String(builtBy), ofMeta((meta) => ({
      ...meta,
      settings: isRecord(meta['settings']) ? { ...meta['settings'], anisotropy: 'lots' } : meta['settings'],
    })));

    const manifest = await scanAssets(registries, root);
    expect(manifest.assets).toEqual([]);
    expect(manifest.refused.map((file) => [file.path, file.diagnostics.map((fault) => fault.path.join('.'))])).toEqual([
      ['assets/textures/t0.png.meta.json', ['settings.anisotropy']],
    ]);
  });

  it('reads a sidecar again when what it holds of it is of another shape', async () => {
    const root = await projectWith(1, 0);
    const ids = await assetIds(root);
    const builtBy = (await readRecord(indexFile(root, 'assets.index.json')))['builtBy'];
    await rewriteValues(root, 'assets.index.json', String(builtBy), (value) => ({ ...value, file: 'the day before' }));

    expect(await assetIds(root)).toEqual(ids);
  });

  it('drops a file that is gone rather than remembering it for ever', async () => {
    const root = await projectWith(3, 0);
    await scanAssets(registries, root);
    await rm(join(root, ASSETS_DIR, 'textures', 't1.png'), { force: true });

    const manifest = await scanAssets(registries, root);
    expect(manifest.assets.map((asset) => asset.name).sort()).toEqual(['t0', 't2']);
    expect(Object.keys(await indexEntries(root, 'assets.index.json'))).toHaveLength(2);
  });
});

describe('what the index declines to answer for', () => {
  /*
   * The cache avoids a read, never a judgement: a sidecar an older build wrote
   * is refused and left out, and a warm index must not stand in the way of that
   * by serving what it read before.
   */
  it('still refuses a sidecar an older build wrote, and leaves it as found', async () => {
    const root = await projectWith(1, 0);
    const ids = await assetIds(root);
    const file = join(root, ASSETS_DIR, 'textures', 't0.png');

    // Rolled back to format 1 under a warm index, exactly as opening a project
    // last touched by an older build would present it.
    const old = JSON.stringify({ version: 1, id: ids['t0'], kind: 'texture', importedAt: 1, hash: 'h' });
    await writeFile(`${file}${ASSET_META_SUFFIX}`, old, 'utf8');

    expect((await scanAssets(registries, root)).assets).toEqual([]);
    expect(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8')).toBe(old);
  });

  it('re-reads a sidecar something else edited', async () => {
    const root = await projectWith(1, 0);
    await scanAssets(registries, root);
    const file = join(root, ASSETS_DIR, 'textures', 't0.png');

    const meta = await readRecord(`${file}${ASSET_META_SUFFIX}`);
    const settings = isRecord(meta['settings']) ? meta['settings'] : {};
    await writeFile(`${file}${ASSET_META_SUFFIX}`, JSON.stringify({ ...meta, settings: { ...settings, flipY: false } }, null, 2), 'utf8');

    const manifest = await scanAssets(registries, root);
    expect(manifest.assets[0]?.settings).toMatchObject({ flipY: false });
  });

  it('re-reads a scene whose id changed on disk', async () => {
    const root = await projectWith(0, 1);
    const before = (await discoverScenes(root)).scenes;
    const file = join(root, SCENES_DIR, 'Level0.scene.json');

    const replacement = createEmptyScene('Level0');
    await writeFile(file, serializeScene(registries, replacement), 'utf8');

    const after = (await discoverScenes(root)).scenes;
    expect(after[0]?.id).toBe(replacement.id);
    expect(after[0]?.id).not.toBe(before[0]?.id);
  });

  /*
   * What the index holds for a scene is an id, and it is checked when it is
   * reused: one that is not — a hand-edited cache, or a value some other build
   * left — is a read, and not a scene named `''`.
   */
  it('reads a scene again when what the index holds for it is not an id', async () => {
    const root = await projectWith(0, 1);
    const before = (await discoverScenes(root)).scenes;
    const path = indexFile(root, 'scenes.index.json');
    const written = JSON.parse(await readFile(path, 'utf8'));
    for (const entry of Object.values<{ v: unknown }>(written.entries)) entry.v = '';
    await writeFile(path, JSON.stringify(written), 'utf8');

    expect((await discoverScenes(root)).scenes).toEqual(before);
  });

  /*
   * The build before this one listed a scene file with no id under its path, and
   * cached the path as its id. Its index says the file is unchanged, and it is:
   * what changed is that a path is not an id. The index names what built it, so
   * that one is thrown away, and the file is read again and not listed.
   */
  it('does not serve a path as the id of a scene from an index an earlier build wrote', async () => {
    const root = await projectWith(0, 1);
    const hand = join(root, SCENES_DIR, 'Hand.scene.json');
    await writeFile(hand, '{ "name": "Hand" }', 'utf8');
    const info = await stat(hand);
    await mkdir(join(root, CACHE_DIR), { recursive: true });
    await writeFile(
      indexFile(root, 'scenes.index.json'),
      JSON.stringify({
        builtBy: ENGINE_VERSION,
        entries: { [`${SCENES_DIR}/Hand.scene.json`]: { m: info.mtimeMs, s: info.size, v: `${SCENES_DIR}/Hand.scene.json` } },
      }),
      'utf8',
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    try {
      expect((await discoverScenes(root)).scenes.map((scene) => scene.name)).toEqual(['Level0']);
    } finally {
      warn.mockRestore();
    }
  });

  /*
   * A file replaced by one of exactly the same length within the same clock
   * tick is the one thing mtime and size cannot see. The stamp is only as fine
   * as the file system's timestamps — nanoseconds on APFS and ext4 — so this
   * pins the platforms we ship on rather than a promise we cannot keep
   * everywhere. If it ever fails, `.studio/` is disposable: that is the fix.
   */
  it('sees a replacement of exactly the same size, because the timestamp moves', async () => {
    const root = await projectWith(0, 1);
    const file = join(root, SCENES_DIR, 'Level0.scene.json');
    // Warms the index, which the replacement below has to get past.
    (await discoverScenes(root)).scenes;
    const sizeBefore = (await stat(file)).size;

    // The same document under another id of the same length: the file is byte
    // for byte the same size and only the timestamp can tell them apart.
    const swapped = createSceneId();
    const original = unwrap(decodeScene(registries, await readFile(file, 'utf8')), 'Scene file');
    await writeFile(file, serializeScene(registries, { ...original, id: swapped }), 'utf8');
    expect((await stat(file)).size).toBe(sizeBefore);

    expect((await discoverScenes(root)).scenes[0]?.id).toBe(swapped);
  });
});

describe('scanning concurrently with an index', () => {
  /*
   * An export once started three scans at once. `upgradeContracts.test.ts` pins
   * that they agree on ids when no sidecars exist; this pins that adding a
   * shared cache underneath them does not change the answer — three writers of
   * one index file, through a temporary file and a rename like every other
   * write to a project, so a reader gets one of them whole.
   */
  it('agrees with itself, warm or cold', async () => {
    const root = await projectWith(12, 0);

    const cold = await Promise.all([
      scanAssets(registries, root),
      scanAssets(registries, root),
      scanAssets(registries, root),
    ]);
    const signature = (manifest: { assets: { name: string; id: string }[] }) =>
      manifest.assets.map((asset) => `${asset.name}:${asset.id}`).sort().join(',');

    expect(signature(cold[1])).toBe(signature(cold[0]));
    expect(signature(cold[2])).toBe(signature(cold[0]));

    const warm = await Promise.all([
      scanAssets(registries, root),
      scanAssets(registries, root),
      scanAssets(registries, root),
    ]);
    expect(signature(warm[0])).toBe(signature(cold[0]));
    expect(signature(warm[2])).toBe(signature(cold[0]));
  });

  it('survives a rename the way the editor does one', async () => {
    const root = await projectWith(5, 0);
    const ids = await assetIds(root);
    const from = join(root, ASSETS_DIR, 'textures', 't2.png');
    const to = join(root, ASSETS_DIR, 'textures', 'renamed.png');

    await rename(from, to);
    await rename(`${from}${ASSET_META_SUFFIX}`, `${to}${ASSET_META_SUFFIX}`);

    const after = await assetIds(root);
    // The id follows the file, which is the whole reason a sidecar exists.
    expect(after['renamed']).toBe(ids['t2']);
    expect(after['t2']).toBeUndefined();
    expect(after['t0']).toBe(ids['t0']);
  });
});
