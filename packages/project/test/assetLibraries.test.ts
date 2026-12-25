import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ASSETS_DIR,
  ASSET_META_SUFFIX,
  MATERIAL_ASSET_VERSION,
  createAssetId,
  createMaterial,
  createMeshEntity,
  createPrefabDoc,
  documentsOf,
  fixedId,
  materialKind,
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

/** Puts a document's file and its sidecar, by hand: a file this build did not write. */
async function put(root: string, path: string, id: string, kind: 'material' | 'sample.tuning', text: string): Promise<void> {
  const file = join(root, ASSETS_DIR, path);
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, text, 'utf8');
  await writeFile(`${file}${ASSET_META_SUFFIX}`, sidecarText(id, kind), 'utf8');
}

describe('the libraries a window reads', () => {
  it('are every library kind’s files as text, from one look, a kind with none left out', async () => {
    const root = await project();
    const STONE = fixedId('asset', 'stone');
    await put(root, 'materials/Stone.material.json', STONE, 'material', writeDocument(registries, materialKind, createMaterial()));
    const crate = createMeshEntity('box');
    const prefab = createPrefabDoc('Crate', [crate.entity], crate.entity.id);
    await createDocument(registries, root, prefabKind.id, 'Crate', writeDocument(registries, prefabKind, prefab), prefab.id);

    const texts = await readLibraryTexts(registries, root, (await scanAssets(registries, root)).assets);

    expect(Object.keys(texts).sort()).toEqual(['material', 'prefab']);
    expect(texts['material']).toEqual({ [STONE]: writeDocument(registries, materialKind, createMaterial()) });
    expect(Object.keys(texts['prefab'] ?? {})).toEqual([prefab.id]);
  });
});

describe('a document read in this process', () => {
  it('is refused, named, when its format refuses it, and the others are read', async () => {
    const root = await project();
    const STONE = fixedId('asset', 'stone');
    const FUTURE = fixedId('asset', 'future');
    const OLD = fixedId('asset', 'old');
    await put(root, 'materials/Stone.material.json', STONE, 'material', writeDocument(registries, materialKind, createMaterial()));
    await put(root, 'materials/Future.material.json', FUTURE, 'material', JSON.stringify({ version: 99, material: createMaterial() }));
    // Written before a property existed: nothing fills it now.
    await put(root, 'materials/Old.material.json', OLD, 'material', JSON.stringify({ version: MATERIAL_ASSET_VERSION, material: { color: '#ff0000' } }));

    const libraries = await readLibraries(registries, root, (await scanAssets(registries, root)).assets);

    // Every library kind, one with no file of its own among them.
    expect([...libraries.keys()].sort()).toEqual(
      registries.assetKinds.values().flatMap(({ id, library }) => (library === undefined ? [] : [id])).sort(),
    );
    const documents = documentsOf(libraries, materialKind);
    expect([...documents.keys()]).toEqual([STONE]);
    expect(documents.get(STONE)?.color).toBe(createMaterial().color);
    const refused = libraries.get('material')?.refused;
    expect(refused?.get(FUTURE)).toMatchObject({ path: 'assets/materials/Future.material.json' });
    expect(refused?.get(FUTURE)?.diagnostics.map((fault) => fault.message)).toEqual([
      `written in format 99; this build reads format ${MATERIAL_ASSET_VERSION} and does not convert it`,
    ]);
    expect(refused?.get(OLD)?.diagnostics.map((fault) => fault.path.join('.'))).toContain('material.roughness');
  });
});

describe('a document a window writes', () => {
  it('is created under the window’s id with its sidecar, then saved in place, its hash in step', async () => {
    const root = await project();
    const id = createAssetId();
    const file = join(root, ASSETS_DIR, 'tunings', 'Slow.tuning.json');

    const created = await createDocument(registries, root, 'sample.tuning', 'Slow', writeDocument(registries, samples.tuningKind, samples.tuningOf(null)), id);
    expect(created).toMatchObject({ addedFolders: ['tunings'], read: ['assets/tunings/Slow.tuning.json'] });
    expect(JSON.parse(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8'))).toMatchObject({ id, kind: 'sample.tuning' });

    const slower = { ...samples.tuningOf(null), gain: 0.05 };
    await saveDocument(registries, root, 'sample.tuning', 'assets/tunings/Slow.tuning.json', writeDocument(registries, samples.tuningKind, slower));

    expect(await readFile(file, 'utf8')).toBe(writeDocument(registries, samples.tuningKind, slower));
    expect(JSON.parse(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8'))).toMatchObject({ id, hash: await hashFile(file) });
  });

  it('is created in the folder it is asked for, made if there is none', async () => {
    const root = await project();
    const slow = writeDocument(registries, samples.tuningKind, samples.tuningOf(null));

    const created = await createDocument(registries, root, 'sample.tuning', 'Slow', slow, createAssetId(), 'props/masts');

    expect(created).toMatchObject({ addedFolders: ['props', 'props/masts'], read: ['assets/props/masts/Slow.tuning.json'] });
    expect(await readFile(join(root, ASSETS_DIR, 'props/masts/Slow.tuning.json'), 'utf8')).toBe(slow);
    await expect(createDocument(registries, root, 'sample.tuning', 'Slow', slow, createAssetId(), '../..')).rejects.toThrow();
  });

  it('is refused, each fault named, when its format refuses it, and nothing is written', async () => {
    const root = await project();
    const id = createAssetId();
    await createDocument(registries, root, 'material', 'Brick', writeDocument(registries, materialKind, createMaterial()), id);
    const file = join(root, ASSETS_DIR, 'materials', 'Brick.material.json');
    const before = await readFile(file, 'utf8');

    await expect(
      saveDocument(registries, root, 'material', 'assets/materials/Brick.material.json', JSON.stringify({ version: 99, material: {} })),
    ).rejects.toThrow('Material could not be written:\nversion: written in format 99');
    await expect(
      saveDocument(registries, root, 'prefab', 'assets/materials/Brick.material.json', '{}'),
    ).rejects.toThrow('is not a prefab asset');

    expect(await readFile(file, 'utf8')).toBe(before);
  });
});
