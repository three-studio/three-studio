import { assertDefined, createAssetId, findComponent, fixedId, type AssetId, type AssetKind } from '@three-studio/core';
import { createMaterial, materialKind, type MaterialDef } from '@three-studio/render3d/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { Mesh } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assetKindMime } from '../../../packages/editor/src/assets/assetDrag';
import { currentContext } from '../../../packages/editor/src/commands/command';
import { acceptsAssetDrag, placeAsset } from '../../../packages/editor/src/commands/placeEntity';
import { documentValues, editAssetValue, showsSettings } from '../../../packages/editor/src/inspector/AssetInspector';
import { deriveRows } from '../../../packages/editor/src/inspector/derivePane';
import { isSeparator } from '../../../packages/editor/src/inspector/fields';
import { assetFace } from '../../../packages/editor/src/panels/project/face';
import { selectSelection, selectUndoLabel } from '../../../packages/editor/src/services/documents';
import { assetEntry } from '../../../packages/editor/test/editRig';
import { seed, seedDocuments, testServices, watchSaves } from '../../../packages/editor/test/services';
import { previewModel } from '../src/editor/importPreview';
import { stubModels } from './modelFiles';
import { windowRegistries } from './windowRegistries';

/*
 * A model and a material as the Project panel and the Inspector show them: a
 * model by its icon, what a drop of it places and a preview held through the
 * project's cache, a material's values edited as a mesh's linked material is.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const registries = windowRegistries();
const STONE = fixedId('asset', 'mat-stone');
const HOUSE = fixedId('asset', 'model-house');

function kindOf(kind: AssetKind) {
  return assertDefined(registries.assetKinds.get(kind), kind);
}

/** Every promise already settled has run its callbacks: each file write asked has landed. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('a model in the Project panel', () => {
  it('is drawn by its icon', () => {
    const tree = assetEntry(registries, createAssetId(), 'model', 'assets/models/Tree.glb');
    const { picture } = assetFace(registries.assetKindViews, testServices({ registries }).console, tree);
    expect(renderToStaticMarkup(createElement('div', null, picture))).toContain('lucide-box');
  });

  it('is placed by a drop as a model, where it was let go', () => {
    const services = testServices({ registries });
    const house = assetEntry(registries, HOUSE, 'model', 'assets/models/house.fbx');
    seed(services.assets.store, { manifest: { ...services.assets.store.getState().manifest, assets: [house] } });

    placeAsset(registries.assetKindViews, currentContext(registries, services), HOUSE, { point: [4, 0, 0] });

    const id = assertDefined(selectSelection(services.documents.store.getState())[0], 'the model placed');
    expect(findComponent(services.documents.content(), id, 'model')?.assetId).toBe(HOUSE);
    expect(services.documents.content().entities.get(id)?.transform.position).toEqual([4, 0, 0]);
  });

  it('is the one of the three kinds a drop places', () => {
    const accepted = (['model', 'material', 'shader'] as const).filter((kind) => acceptsAssetDrag(registries.assetKindViews, [assetKindMime(kind)]));
    expect(accepted).toEqual(['model']);
  });
});

describe("a material asset's values", () => {
  const stone: MaterialDef = createMaterial('#777777');
  const material = assetEntry(registries, STONE, 'material', 'assets/materials/Stone.material.json');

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

describe("an imported model's preview", () => {
  it("is held through the project's cache while it is shown, and given back to it", async () => {
    stubModels(() => [new Mesh()]);
    const services = testServices({ registries });
    const house = assetEntry(registries, HOUSE, 'model', 'assets/models/house.fbx');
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
    const house = assetEntry(registries, HOUSE, 'model', 'assets/models/house.fbx');
    seed(services.assets.store, { manifest: { ...services.assets.store.getState().manifest, assets: [house] } });

    expect(await previewModel({ asset: house }, services)).toBeNull();
    expect(services.project.cache.stats).toMatchObject({ entries: 0, held: 0 });
  });
});
