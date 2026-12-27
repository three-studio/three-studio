import {
  assertDefined,
  createMaterial,
  createMeshEntity,
  defaultSettings,
  fixedId,
  materialKind,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type AssetSettings,
  type MaterialDef,
} from '@three-studio/core';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { Mesh } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sceneWith } from '../../core/test/fixtures';
import { stubModels } from '../../runtime/test/assetFixtures';
import { previewModel } from '../src/import/preview/ModelPreview';
import {
  applyAssetSettings,
  documentValues,
  editAssetValue,
  settingsChanged,
  showsSettings,
} from '../src/inspector/AssetInspector';
import { deriveRows } from '../src/inspector/derivePane';
import { isSeparator } from '../src/inspector/fields';
import { selectUndoLabel } from '../src/services/documents';
import { builtInRegistries } from './registries';
import { assetsHost, seed, seedDocuments, testHost, testServices, watchSaves } from './services';

/*
 * An asset clicked in the Project panel is shown by the Inspector, from what
 * its kind registers: a material's values edited as a mesh's linked material
 * is, its settings as a draft applied or reverted, its preview held through the
 * project's cache.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const registries = builtInRegistries();
const STONE = fixedId('asset', 'mat-stone');
const BRICK = fixedId('asset', 'tex-brick');
const HOUSE = fixedId('asset', 'model-house');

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

function kindOf(kind: AssetKind) {
  return assertDefined(registries.assetKinds.get(kind), kind);
}

/** Every promise already settled has run its callbacks: each file write asked has landed. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the asset inspected', () => {
  it('is set by a click, which clears the selection, and cleared by a selection', () => {
    const { ui, documents } = testServices({ registries });
    const cube = createMeshEntity('box');
    documents.load(sceneWith([cube]), [cube.entity.id]);

    ui.inspectAsset(BRICK);
    expect(ui.store.getState().inspectedAsset).toBe(BRICK);
    expect(documents.selection().isEmpty).toBe(true);

    documents.select([cube.entity.id]);
    expect(ui.store.getState().inspectedAsset).toBeNull();
  });
});

describe("a material asset's values", () => {
  const stone: MaterialDef = createMaterial('#777777');
  const material = asset(STONE, 'material', 'assets/materials/Stone.material.json');

  function servicesWithStone() {
    const services = testServices({ registries });
    seedDocuments(services.assets, materialKind, new Map([[STONE, stone]]));
    const saved = vi.fn((assetId: AssetId, values: MaterialDef) => {
      seedDocuments(services.assets, materialKind, new Map([[assetId, values]]));
    });
    watchSaves(services.assets).on(materialKind, saved);
    return { services, saved };
  }

  it("are the rows of its kind's values, where a material's settings show none", () => {
    const schema = assertDefined(documentValues(kindOf('material')), 'the values');
    const rows = deriveRows(schema, stone).entries.filter((row) => !isSeparator(row));
    expect(rows.map((row) => ('path' in row ? row.path.join('.') : ''))).toContain('roughness');
    expect(showsSettings(kindOf('material'), material.settings)).toBe(false);
    expect(documentValues(kindOf('prefab'))).toBeNull();
  });

  it('are written to its file on the last event of a gesture, one undo step', async () => {
    const { services, saved } = servicesWithStone();
    const roughness = { path: ['roughness'], label: 'Roughness' };

    editAssetValue(services, kindOf('material'), material, roughness, 0.3, false);
    await settle();
    expect(saved).not.toHaveBeenCalled();

    editAssetValue(services, kindOf('material'), material, roughness, 0.2, true);
    await settle();
    expect(saved).toHaveBeenLastCalledWith(STONE, { ...stone, roughness: 0.2 });
    expect(selectUndoLabel(services.documents.store.getState())).toBe('Edit material Roughness');

    services.documents.undo();
    await settle();
    expect(saved).toHaveBeenLastCalledWith(STONE, stone);
  });

  it('are tuned during Play, the file kept', async () => {
    const { services, saved } = servicesWithStone();
    seed(services.play.store, { playState: 'playing' });

    editAssetValue(services, kindOf('material'), material, { path: ['roughness'], label: 'Roughness' }, 0.9, true);
    await settle();

    expect(saved).not.toHaveBeenCalled();
    expect(services.play.tunedAssetValues('material', STONE)).toEqual({ ...stone, roughness: 0.9 });
  });
});

describe("a texture's settings", () => {
  const brick = asset(BRICK, 'texture', 'assets/textures/brick.png');

  /** Its settings, a draft that sharpens it. */
  function sharpened(entry: AssetEntry): AssetSettings {
    const settings = entry.settings;
    if (settings.kind !== 'texture') throw new Error('a texture');
    return { ...settings, anisotropy: 8 };
  }

  it('wait for a change before they can be applied or reverted', () => {
    expect(showsSettings(kindOf('texture'), brick.settings)).toBe(true);
    expect(settingsChanged(brick, brick.settings)).toBe(false);
    expect(settingsChanged(brick, sharpened(brick))).toBe(true);
    // Reverted: the draft is the asset's settings again, a copy or not.
    expect(settingsChanged(brick, structuredClone(brick.settings))).toBe(false);
  });

  it('are applied through the assets service, the reload recorded, under one toast', async () => {
    const sharper = { ...brick, settings: sharpened(brick) };
    const host = assetsHost(
      () => ({ assets: [brick] }),
      (tell) => ({ 'assets:setSettings': () => tell({ entries: [sharper], reloaded: [BRICK] }) }),
    );
    const services = testServices({ registries, host: host.bridge });
    await services.assets.refresh();

    // Whether it was applied: what lets the pane drop its draft.
    expect(await applyAssetSettings(services, brick, sharper.settings)).toBe(true);

    expect(host.invoked).toContainEqual(['assets:setSettings', [brick.path, sharper.settings]]);
    expect(services.assets.byId(BRICK)).toEqual(sharper);
    expect(services.assets.store.getState().reloads.at.get(BRICK)).toBe(1);
    expect(services.notifications.store.getState().toasts.map((toast) => [toast.kind, toast.title])).toEqual([
      ['success', 'Applied settings to brick'],
    ]);
  });

  it('refused, say so in the toast and change nothing', async () => {
    const host = testHost({
      'assets:setSettings': () => {
        throw new Error('anisotropy: must be a whole number');
      },
    });
    const services = testServices({ registries, host: host.bridge });
    seed(services.assets.store, { manifest: { ...services.assets.store.getState().manifest, assets: [brick] } });

    expect(await applyAssetSettings(services, brick, sharpened(brick))).toBe(false);

    expect(services.assets.byId(BRICK)).toBe(brick);
    expect(services.assets.store.getState().reloads.count).toBe(0);
    expect(services.notifications.store.getState().toasts.map((toast) => [toast.kind, toast.title])).toEqual([
      ['error', 'Could not apply settings to brick'],
    ]);
  });
});

describe("an imported model's preview", () => {
  it("is held through the project's cache while it is shown, and given back to it", async () => {
    stubModels(() => [new Mesh()]);
    const services = testServices({ registries });
    const house = asset(HOUSE, 'model', 'assets/models/house.fbx');
    seed(services.assets.store, { manifest: { ...services.assets.store.getState().manifest, assets: [house] } });
    const { cache } = services.project;

    const shown = assertDefined((await previewModel({ asset: house }, services)) ?? undefined, 'the preview');
    expect(cache.stats).toMatchObject({ entries: 1, held: 1 });
    shown.release();
    expect(cache.stats).toMatchObject({ entries: 1, held: 0 });
  });

  it('is nothing for a file that cannot be read, which nothing holds', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(FBXLoader.prototype, 'loadAsync').mockRejectedValue(new Error('EBUSY'));
    const services = testServices({ registries });
    const house = asset(HOUSE, 'model', 'assets/models/house.fbx');
    seed(services.assets.store, { manifest: { ...services.assets.store.getState().manifest, assets: [house] } });

    expect(await previewModel({ asset: house }, services)).toBeNull();
    expect(services.project.cache.stats).toMatchObject({ entries: 0, held: 0 });
  });
});
