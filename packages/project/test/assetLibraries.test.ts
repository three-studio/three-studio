import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ASSETS_DIR,
  ASSET_META_SUFFIX,
  MATERIAL_ASSET_VERSION,
  assertDefined,
  createAssetId,
  createMaterial,
  createMeshEntity,
  createPhysicsMaterial,
  createPrefabDoc,
  fixedId,
  materialKind,
  physicsMaterialKind,
  prefabKind,
  serializePrefab,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { createDocument, readLibrary, readLibraryTexts, saveDocument } from '../src/assets/assetLibraries';
import { hashFile } from '../src/assets/assetFiles';
import { builtInRegistries, sidecarText } from './registries';
import { scanAssets } from './scan';

const registries = builtInRegistries();

/*
 * Every library kind's documents, read, created and saved through its kind's
 * format: no function here names a kind, and a document the format refuses —
 * another version, a field missing or unknown — is refused with why, never
 * filled or skipped in silence.
 */

async function project(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'studio-libraries-'));
}

const material = assertDefined(materialKind.library, 'the material format');
const physicsMaterial = assertDefined(physicsMaterialKind.library, 'the physics material format');

/** Puts a document's file and its sidecar, by hand: a file this build did not write. */
async function put(root: string, path: string, id: string, kind: 'material' | 'physicsMaterial', text: string): Promise<void> {
  const file = join(root, ASSETS_DIR, path);
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, text, 'utf8');
  await writeFile(`${file}${ASSET_META_SUFFIX}`, sidecarText(id, kind), 'utf8');
}

describe('the libraries a window reads', () => {
  it('are every library kind’s files as text, from one scan, each kind with its record', async () => {
    const root = await project();
    const STONE = fixedId('asset', 'stone');
    await put(root, 'materials/Stone.material.json', STONE, 'material', material.write(registries, createMaterial()));
    const crate = createMeshEntity('box');
    const prefab = createPrefabDoc('Crate', [crate.entity], crate.entity.id);
    await createDocument(registries, root, prefabKind.id, 'Crate', serializePrefab(registries, prefab), prefab.id);

    const texts = await readLibraryTexts(registries, root, await scanAssets(registries, root));

    expect(Object.keys(texts).sort()).toEqual(['material', 'physicsMaterial', 'prefab']);
    expect(texts['material']).toEqual({ [STONE]: material.write(registries, createMaterial()) });
    expect(texts['physicsMaterial']).toEqual({});
    expect(Object.keys(texts['prefab'] ?? {})).toEqual([prefab.id]);
  });
});

describe('a document read in this process', () => {
  it('is refused, named, when its format refuses it, and the others are read', async () => {
    const root = await project();
    const STONE = fixedId('asset', 'stone');
    const FUTURE = fixedId('asset', 'future');
    const OLD = fixedId('asset', 'old');
    await put(root, 'materials/Stone.material.json', STONE, 'material', material.write(registries, createMaterial()));
    await put(root, 'materials/Future.material.json', FUTURE, 'material', JSON.stringify({ version: 99, material: createMaterial() }));
    // Written before a property existed: nothing fills it now.
    await put(root, 'materials/Old.material.json', OLD, 'material', JSON.stringify({ version: MATERIAL_ASSET_VERSION, material: { color: '#ff0000' } }));

    const { documents, refused } = await readLibrary(registries, root, materialKind, await scanAssets(registries, root));

    expect([...documents.keys()]).toEqual([STONE]);
    expect(documents.get(STONE)?.color).toBe(createMaterial().color);
    expect(refused.get(FUTURE)).toMatchObject({ path: 'assets/materials/Future.material.json' });
    expect(refused.get(FUTURE)?.diagnostics.map((fault) => fault.message)).toEqual([
      `written in format 99; this build reads format ${MATERIAL_ASSET_VERSION} and does not convert it`,
    ]);
    expect(refused.get(OLD)?.diagnostics.map((fault) => fault.path.join('.'))).toContain('material.roughness');
  });
});

describe('a document a window writes', () => {
  it('is created under the window’s id with its sidecar, then saved in place, its hash in step', async () => {
    const root = await project();
    const id = createAssetId();
    const file = join(root, ASSETS_DIR, 'physics-materials', 'Ice.physics-material.json');

    const created = await createDocument(registries, root, 'physicsMaterial', 'Ice', physicsMaterial.write(registries, createPhysicsMaterial()), id);
    expect(created).toMatchObject({ addedFolders: ['physics-materials'], read: ['assets/physics-materials/Ice.physics-material.json'] });
    expect(JSON.parse(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8'))).toMatchObject({ id, kind: 'physicsMaterial' });

    const icy = { ...createPhysicsMaterial(), friction: 0.05 };
    await saveDocument(registries, root, 'physicsMaterial', 'assets/physics-materials/Ice.physics-material.json', physicsMaterial.write(registries, icy));

    expect(await readFile(file, 'utf8')).toBe(physicsMaterial.write(registries, icy));
    expect(JSON.parse(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8'))).toMatchObject({ id, hash: await hashFile(file) });
  });

  it('is refused, each fault named, when its format refuses it, and nothing is written', async () => {
    const root = await project();
    const id = createAssetId();
    await createDocument(registries, root, 'material', 'Brick', material.write(registries, createMaterial()), id);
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
