import {
  createMaterial,
  createMeshEntity,
  createPhysicsMaterial,
  defaultSettings,
  emptyAssetChange,
  emptyManifest,
  fixedId,
  serializePrefab,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type PrefabDoc,
  prefabKind,
  materialKind,
  physicsMaterialKind,
  assertDefined,
} from '@three-studio/core';
import { describe, expect, it, vi } from 'vitest';
import { prefabWith } from '../../core/test/fixtures';
import { reloadedSince, remapFolder } from '../src/services/assets';
import { builtInRegistries } from './registries';
import { seed, seedDocuments, testHost, testServices } from './services';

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
 * The manifest crosses the bridge with each asset's settings as JSON, since the
 * preload activates nothing; the window reads them by their kind with its own
 * registries. One its kind refuses — a defect, the main having read it already
 * — joins the files named at open rather than leaving the window with nothing.
 */
describe('the manifest a window reads', () => {
  it("decodes each asset's settings by its kind, and names one its kind refuses", async () => {
    const BRICK = fixedId('asset', 'tex-brick');
    const brick = asset(BRICK, 'texture', 'assets/textures/brick.png');
    const broken = { ...asset(STONE, 'texture', 'assets/textures/stone.png'), settings: { ...brick.settings, anisotropy: 'lots' } };
    const host = testHost({
      'assets:list': { ...emptyManifest(), assets: [brick, broken] },
      'assets:readLibraries': {},
    });
    const { assets } = testServices({ registries, host: host.bridge });

    await assets.refresh();

    const { manifest } = assets.store.getState();
    expect(manifest.assets).toEqual([brick]);
    expect(manifest.refused.map((file) => [file.path, file.diagnostics.map((fault) => fault.path.join('.'))])).toEqual([
      ['assets/textures/stone.png', ['settings.anisotropy']],
    ]);
  });
});

/*
 * Settings applied to an asset replace its entry and are recorded as a reload,
 * by count: the cache forgets the asset as the store says so — before any
 * frame of the edit view or Play, following the same count, mounts again what
 * names it and takes a hold that would otherwise be answered by the old load.
 */
describe('settings applied to an asset', () => {
  it('replace its entry, record its reload, and have the cache forget it at once', async () => {
    const BRICK = fixedId('asset', 'tex-brick');
    const brick = asset(BRICK, 'texture', 'assets/textures/brick.png');
    const sharper = { ...brick, settings: { ...brick.settings, anisotropy: 8 } };
    const host = testHost({ 'assets:setSettings': () => sharper });
    const { assets, project } = testServices({ registries, host: host.bridge });
    seed(assets.store, { manifest: { ...emptyManifest(), assets: [brick, crateEntry] } });
    const invalidate = vi.spyOn(project.cache, 'invalidate');

    await assets.setSettings(BRICK, sharper.settings);

    expect(host.invoked).toContainEqual(['assets:setSettings', [brick.path, sharper.settings]]);
    expect(assets.byId(BRICK)).toEqual(sharper);
    expect(assets.byId(CRATE)).toBe(crateEntry);
    expect(invalidate.mock.calls).toEqual([[BRICK]]);
    const { reloads } = assets.store.getState();
    expect(reloads.count).toBe(1);
    expect([...reloadedSince(reloads, 0)]).toEqual([BRICK]);
    expect(reloadedSince(reloads, 1).size).toBe(0);
  });
});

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
    seed(assets.store, {
      manifest: { ...emptyManifest(), assets: [rubber, ice, stone], folders: ['materials', 'physics-materials'] },
    });
    seedDocuments(assets, materialKind, new Map([[STONE, createMaterial()]]));
    seedDocuments(
      assets,
      physicsMaterialKind,
      new Map([
        [RUBBER, createPhysicsMaterial()],
        [ICE, createPhysicsMaterial()],
      ]),
    );

    await assets.remove(rubber.path);
    expect(assets.library(physicsMaterialKind).documents).toEqual(new Map([[ICE, createPhysicsMaterial()]]));
    expect(assets.library(materialKind).documents).toEqual(new Map([[STONE, createMaterial()]]));

    await assets.remove(stone.path);
    expect(assets.library(materialKind).documents).toEqual(new Map());
    expect(assets.store.getState().manifest.assets.map((entry) => entry.id)).toEqual([ICE]);
  });
});

/*
 * `byId` answers from a map built at the first lookup after the manifest
 * changes: the Hierarchy asks it for every asset each row on screen names. An
 * index that outlived its manifest would mark a deleted asset as present.
 */
describe('an asset by its id', () => {
  it('follows the manifest: a removed entry answers nothing, a listed one its entry', async () => {
    const { assets } = testServices({ registries, host: testHost(removing).bridge });
    const rubber = asset(RUBBER, 'physicsMaterial', 'assets/physics-materials/Rubber.physics-material.json');
    const ice = asset(ICE, 'physicsMaterial', 'assets/physics-materials/Ice.physics-material.json');
    seed(assets.store, { manifest: { ...emptyManifest(), assets: [rubber, ice] } });

    expect(assets.byId(RUBBER)).toBe(rubber);
    expect(assets.byId(STONE)).toBeUndefined();

    await assets.remove(rubber.path);
    expect(assets.byId(RUBBER)).toBeUndefined();
    expect(assets.byId(ICE)).toBe(ice);

    seed(assets.store, { manifest: { ...emptyManifest(), assets: [ice, crateEntry] } });
    expect(assets.byId(CRATE)).toBe(crateEntry);
  });
});

/*
 * The documents expand instances from the service's own prefab table, read
 * where it stands: nothing is pushed. A move that forgot to push used to leave
 * the hierarchy and the viewport drawing a prefab as it was before an edit, or
 * one already deleted.
 */
describe('the prefab table the documents read', () => {

  it('is the service’s after a refresh', async () => {
    const host = testHost({
      'assets:list': { ...emptyManifest(), assets: [crateEntry], folders: ['prefabs'] },
      'assets:readLibraries': { prefab: { [CRATE]: serializePrefab(registries, crate()) } },
    });
    const { assets, documents } = testServices({ registries, host: host.bridge });

    await assets.refresh();

    expect(assets.store.getState().error).toBeNull();
    expect(documents.composed().prefabs).toBe(assets.library(prefabKind).documents);
    expect(documents.composed().prefabs.get(CRATE)?.name).toBe('Crate');
  });

  it('is the service’s after a prefab is saved, before any re-read', async () => {
    const { assets, documents } = testServices({ registries, host: testHost({ 'assets:saveDocument': undefined }).bridge });
    seed(assets.store, { manifest: { ...emptyManifest(), assets: [crateEntry] } });
    seedDocuments(assets, prefabKind, new Map([[CRATE, crate()]]));

    await assets.saveDocument(prefabKind, CRATE, crate('Barrel'));

    expect(documents.composed().prefabs).toBe(assets.library(prefabKind).documents);
    expect(documents.composed().prefabs.get(CRATE)?.name).toBe('Barrel');
  });

  it('is the service’s after a prefab is deleted', async () => {
    const { assets, documents } = testServices({ registries, host: testHost(removing).bridge });
    seed(assets.store, { manifest: { ...emptyManifest(), assets: [crateEntry] } });
    seedDocuments(assets, prefabKind, new Map([[CRATE, crate()]]));

    await assets.remove(crateEntry.path);

    expect(documents.composed().prefabs).toBe(assets.library(prefabKind).documents);
    expect(documents.composed().prefabs.has(CRATE)).toBe(false);
  });
});

/*
 * Each library kind's documents, held by kind and read by the kind's handle.
 * The edit view and the documents' expansion compare a library by identity
 * every frame: a library replaced only when it changes is what lets a
 * material's edit redraw its meshes and leave the prefabs' expansion alone.
 */
describe('the libraries, by kind', () => {
  const stoneText = () => assertDefined(materialKind.library, 'the material format').write(registries, createMaterial());
  const project = () => {
    // Read once: a crate made per read would hold new entity ids each time.
    const crateText = serializePrefab(registries, crate());
    return testHost({
      'assets:list': { ...emptyManifest(), assets: [asset(STONE, 'material', 'assets/materials/Stone.material.json'), crateEntry] },
      'assets:readLibraries': () => ({
        material: { [STONE]: stoneText() },
        prefab: { [CRATE]: crateText },
      }),
      'assets:saveDocument': undefined,
    });
  };

  it('are read by the kind’s handle, typed as its documents', async () => {
    const { assets } = testServices({ registries, host: project().bridge });

    await assets.refresh();

    expect(assets.library(materialKind).documents.get(STONE)?.roughness).toBe(createMaterial().roughness);
    expect(assets.library(prefabKind).documents.get(CRATE)?.name).toBe('Crate');
    expect(assets.library(physicsMaterialKind).documents.size).toBe(0);
  });

  it('keep their identity through a refresh that changed none of them', async () => {
    const { assets } = testServices({ registries, host: project().bridge });
    await assets.refresh();
    const before = assets.store.getState().libraries;

    await assets.refresh();

    expect(assets.store.getState().libraries).toBe(before);
  });

  it('replace only the kind a save changed', async () => {
    const { assets } = testServices({ registries, host: project().bridge });
    await assets.refresh();
    const materials = assets.library(materialKind);
    const prefabs = assets.library(prefabKind);

    await assets.saveDocument(prefabKind, CRATE, crate('Barrel'));

    expect(assets.library(materialKind)).toBe(materials);
    expect(assets.library(prefabKind)).not.toBe(prefabs);
    expect(assets.library(prefabKind).documents.get(CRATE)?.name).toBe('Barrel');
  });
});
