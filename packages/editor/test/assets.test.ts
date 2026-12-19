import {
  createMaterial,
  createMeshEntity,
  createPhysicsMaterial,
  defaultSettings,
  emptyAssetChange,
  emptyManifest,
  fixedId,
  jsonOf,
  prefabJsonOf,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type PrefabDoc,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { prefabWith } from '../../core/test/fixtures';
import { remapFolder } from '../src/services/assets';
import { useDocumentStore } from '../src/state/documentStore';
import { builtInRegistries } from './registries';
import { seedAssets, testHost, testServices } from './services';

const registries = builtInRegistries();

const RUBBER = fixedId('asset', 'pm-rubber');
const ICE = fixedId('asset', 'pm-ice');
const STONE = fixedId('asset', 'mat-stone');
const CRATE = fixedId('asset', 'prefab-crate');

function asset(id: AssetId, kind: AssetKind, path: string): AssetEntry {
  return {
    id,
    name: path.slice(path.lastIndexOf('/') + 1, path.indexOf('.')),
    kind,
    path,
    folder: path.slice('assets/'.length, path.lastIndexOf('/')),
    sizeBytes: 1,
    modifiedAt: 1,
    importedAt: 1,
    hash: 'h',
    settings: defaultSettings(registries, kind, path),
    importedPath: null,
  };
}

/** A prefab filed under `CRATE`, as the main process reads one: it carries the id it is filed under. */
function crate(name = 'Crate'): PrefabDoc {
  const root = createMeshEntity('box');
  return { ...prefabWith(name, [root], root.entity.id), id: CRATE };
}

const crateEntry = asset(CRATE, 'prefab', 'assets/prefabs/Crate.prefab.json');

/** A host that removes whatever path it is asked to, as the main process answers a delete. */
const removing = { 'assets:remove': (path: string) => ({ ...emptyAssetChange(), removed: [path] }) };

/*
 * Two things point at a folder while it is being renamed — the Project panel's
 * current folder and the import dialog's destination — and neither is allowed
 * to end up naming something that is no longer there.
 */
describe('remapFolder', () => {
  it('follows the folder itself', () => {
    expect(remapFolder('models', 'models', 'meshes')).toBe('meshes');
  });

  it('follows a descendant', () => {
    expect(remapFolder('models/props/crates', 'models', 'meshes')).toBe('meshes/props/crates');
  });

  it('follows a folder renamed in place', () => {
    expect(remapFolder('models/props', 'models/props', 'models/furniture')).toBe('models/furniture');
  });

  it('leaves an unrelated folder alone', () => {
    expect(remapFolder('textures', 'models', 'meshes')).toBe('textures');
  });

  it('does not match a sibling that merely starts with the same text', () => {
    // The trap a bare `startsWith` falls into: renaming `models` would drag the
    // browser out of `models-old`, which nothing touched.
    expect(remapFolder('models-old', 'models', 'meshes')).toBe('models-old');
    expect(remapFolder('models-old/props', 'models', 'meshes')).toBe('models-old/props');
  });

  it('falls back to the parent when the folder is removed', () => {
    expect(remapFolder('models/props', 'models/props', null)).toBe('models');
    expect(remapFolder('models', 'models', null)).toBe('');
  });

  it('leaves everything alone when the root is named', () => {
    // The root cannot be renamed or removed, and treating `''` as a prefix
    // would rewrite every path in the project.
    expect(remapFolder('models/props', '', 'meshes')).toBe('models/props');
  });
});

/*
 * A delete is the one asset change this window makes without reading the
 * project again, so the tables read before it are this window's to keep in step:
 * Play, a launch and the Inspector read them.
 */
describe('deleting an asset', () => {
  it('a deleted asset leaves the table it was read into, so nothing is built with it any more', async () => {
    const { assets } = testServices({ registries, host: testHost(removing).bridge });
    const rubber = asset(RUBBER, 'physicsMaterial', 'assets/physics-materials/Rubber.physics-material.json');
    const ice = asset(ICE, 'physicsMaterial', 'assets/physics-materials/Ice.physics-material.json');
    const stone = asset(STONE, 'material', 'assets/materials/Stone.material.json');
    seedAssets(assets, {
      manifest: { ...emptyManifest(), assets: [rubber, ice, stone], folders: ['materials', 'physics-materials'] },
      materials: new Map([[STONE, createMaterial()]]),
      physicsMaterials: new Map([
        [RUBBER, createPhysicsMaterial()],
        [ICE, createPhysicsMaterial()],
      ]),
    });

    await assets.remove(rubber.path);
    expect(assets.store.getState().physicsMaterials).toEqual(new Map([[ICE, createPhysicsMaterial()]]));
    expect(assets.store.getState().materials).toEqual(new Map([[STONE, createMaterial()]]));

    await assets.remove(stone.path);
    expect(assets.store.getState().materials).toEqual(new Map());
    expect(assets.store.getState().manifest.assets.map((entry) => entry.id)).toEqual([ICE]);
  });
});

/*
 * The document's instances expand from the prefab table it holds, and that table
 * is pushed by the assets service each time its own moves: the document reaches
 * no service. A move that forgot to push left the hierarchy and the viewport
 * drawing a prefab as it was before an edit, or one already deleted.
 */
describe('the prefab table the document holds', () => {
  const documentPrefabs = () => useDocumentStore.getState().prefabs;

  it('is the service’s after a refresh', async () => {
    const host = testHost({
      'assets:list': { ...emptyManifest(), assets: [crateEntry], folders: ['prefabs'] },
      'assets:readMaterials': {},
      'assets:readPhysicsMaterials': {},
      'assets:readPrefabs': { [CRATE]: jsonOf(prefabJsonOf(registries, crate())) },
    });
    const { assets } = testServices({ registries, host: host.bridge });

    await assets.refresh();

    expect(assets.store.getState().error).toBeNull();
    expect(documentPrefabs()).toBe(assets.store.getState().prefabs);
    expect(documentPrefabs().get(CRATE)?.name).toBe('Crate');
  });

  it('is the service’s after a prefab is saved, before any re-read', async () => {
    const { assets } = testServices({ registries, host: testHost({ 'assets:savePrefab': undefined }).bridge });
    seedAssets(assets, {
      manifest: { ...emptyManifest(), assets: [crateEntry] },
      prefabs: new Map([[CRATE, crate()]]),
    });

    await assets.savePrefab(CRATE, crate('Barrel'));

    expect(documentPrefabs()).toBe(assets.store.getState().prefabs);
    expect(documentPrefabs().get(CRATE)?.name).toBe('Barrel');
  });

  it('is the service’s after a prefab is deleted', async () => {
    const { assets } = testServices({ registries, host: testHost(removing).bridge });
    seedAssets(assets, {
      manifest: { ...emptyManifest(), assets: [crateEntry] },
      prefabs: new Map([[CRATE, crate()]]),
    });

    await assets.remove(crateEntry.path);

    expect(documentPrefabs()).toBe(assets.store.getState().prefabs);
    expect(documentPrefabs().has(CRATE)).toBe(false);
  });
});
