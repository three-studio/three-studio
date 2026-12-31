import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ASSETS_DIR,
  ASSET_META_SUFFIX,
  createAssetId,
  createPrefabDoc,
  documentsOf,
  fixedId,
  prefabKind,
  writeDocument,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import { createDocument, readLibraries, readLibraryTexts, saveDocument } from '../src/assets/assetLibraries';
import { hashFile } from '../src/assets/assetFiles';
import { builtInRegistries, sidecarText } from './registries';
import { scanAssets } from './scan';

const registries = builtInRegistries();
samples.activate(registries);

/*
 * Every library kind's documents, read, created and saved through its kind's
 * format: no function here names a kind, and a document the format refuses —
 * another version, a field missing or unknown — is refused with why, never
 * filled or skipped in silence.
 */

async function project(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'studio-libraries-'));
}

/** A tuning at these values, as its file holds it. */
const tuningText = (gain: number): string => writeDocument(registries, samples.tuningKind, { ...samples.tuningOf(null), gain });

/** Puts a tuning's file and its sidecar, by hand: a file this build did not write. */
async function put(root: string, path: string, id: string, text: string): Promise<void> {
  const file = join(root, ASSETS_DIR, path);
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, text, 'utf8');
  await writeFile(`${file}${ASSET_META_SUFFIX}`, sidecarText(id, 'sample.tuning', {}, registries), 'utf8');
}

describe('the libraries a window reads', () => {
  it('are every library kind’s files as text, from one look, a kind with none left out', async () => {
    const root = await project();
    const SLOW = fixedId('asset', 'slow');
    await put(root, 'tunings/Slow.tuning.json', SLOW, tuningText(0.25));
    const crate = samples.boxEntity('Crate');
    const prefab = createPrefabDoc('Crate', [crate.entity], crate.entity.id);
    await createDocument(registries, root, prefabKind.id, 'Crate', writeDocument(registries, prefabKind, prefab), prefab.id);

    const texts = await readLibraryTexts(registries, root, (await scanAssets(registries, root)).assets);

    expect(Object.keys(texts).sort()).toEqual(['prefab', 'sample.tuning']);
    expect(texts['sample.tuning']).toEqual({ [SLOW]: tuningText(0.25) });
    expect(Object.keys(texts['prefab'] ?? {})).toEqual([prefab.id]);
  });
});

describe('a document read in this process', () => {
  it('is refused, named, when its format refuses it, and the others are read', async () => {
    const root = await project();
    const SLOW = fixedId('asset', 'slow');
    const FUTURE = fixedId('asset', 'future');
    const OLD = fixedId('asset', 'old');
    await put(root, 'tunings/Slow.tuning.json', SLOW, tuningText(0.25));
    await put(root, 'tunings/Future.tuning.json', FUTURE, tuningText(0.25).replace('"version": 1', '"version": 99'));
    // Written before a property existed: nothing fills it now.
    await put(root, 'tunings/Old.tuning.json', OLD, tuningText(0.25).replace('"gain": 0.25,', ''));

    const libraries = await readLibraries(registries, root, (await scanAssets(registries, root)).assets);

    // Every library kind, one with no file of its own among them.
    expect([...libraries.keys()].sort()).toEqual(
      registries.assetKinds.values().flatMap(({ id, library }) => (library === undefined ? [] : [id])).sort(),
    );
    const documents = documentsOf(libraries, samples.tuningKind);
    expect([...documents.keys()]).toEqual([SLOW]);
    expect(documents.get(SLOW)?.gain).toBe(0.25);
    const refused = libraries.get('sample.tuning')?.refused;
    expect(refused?.get(FUTURE)).toMatchObject({ path: 'assets/tunings/Future.tuning.json' });
    expect(refused?.get(FUTURE)?.diagnostics.map((fault) => fault.message)).toEqual([
      'written in format 99; this version reads format 1 and does not convert it',
    ]);
    expect(refused?.get(OLD)?.diagnostics.map((fault) => fault.path.at(-1))).toEqual(['gain']);
  });
});

describe('a document a window writes', () => {
  it('is created under the window’s id with its sidecar, then saved in place, its hash in step', async () => {
    const root = await project();
    const id = createAssetId();
    const file = join(root, ASSETS_DIR, 'tunings', 'Slow.tuning.json');

    const created = await createDocument(registries, root, 'sample.tuning', 'Slow', tuningText(1), id);
    expect(created).toMatchObject({ addedFolders: ['tunings'], read: ['assets/tunings/Slow.tuning.json'] });
    expect(JSON.parse(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8'))).toMatchObject({ id, kind: 'sample.tuning' });

    await saveDocument(registries, root, 'sample.tuning', 'assets/tunings/Slow.tuning.json', tuningText(0.05));

    expect(await readFile(file, 'utf8')).toBe(tuningText(0.05));
    expect(JSON.parse(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8'))).toMatchObject({ id, hash: await hashFile(file) });
  });

  it('is created in the folder it is asked for, made if there is none', async () => {
    const root = await project();
    const slow = tuningText(1);

    const created = await createDocument(registries, root, 'sample.tuning', 'Slow', slow, createAssetId(), 'props/masts');

    expect(created).toMatchObject({ addedFolders: ['props', 'props/masts'], read: ['assets/props/masts/Slow.tuning.json'] });
    expect(await readFile(join(root, ASSETS_DIR, 'props/masts/Slow.tuning.json'), 'utf8')).toBe(slow);
    await expect(createDocument(registries, root, 'sample.tuning', 'Slow', slow, createAssetId(), '../..')).rejects.toThrow();
  });

  it('is refused, each fault named, when its format refuses it, and nothing is written', async () => {
    const root = await project();
    const id = createAssetId();
    await createDocument(registries, root, 'sample.tuning', 'Slow', tuningText(1), id);
    const file = join(root, ASSETS_DIR, 'tunings', 'Slow.tuning.json');
    const before = await readFile(file, 'utf8');

    await expect(
      saveDocument(registries, root, 'sample.tuning', 'assets/tunings/Slow.tuning.json', JSON.stringify({ version: 99 })),
    ).rejects.toThrow('Tuning could not be written:\nversion: written in format 99');
    await expect(
      saveDocument(registries, root, 'prefab', 'assets/tunings/Slow.tuning.json', '{}'),
    ).rejects.toThrow('is not a prefab asset');

    expect(await readFile(file, 'utf8')).toBe(before);
  });
});
