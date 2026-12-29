import {
  assertDefined,
  createCoreRegistries,
  createEntity,
  findComponent,
  fixedId,
  type AssetId,
  type ComponentDefinition,
  type EntityId,
} from '@three-studio/core';
import {
  createMaterial,
  createMeshComponent,
  materialKind,
  meshType,
  type MaterialDef,
  type MeshComponent,
} from '@three-studio/render3d/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import {
  editLinkedAsset,
  effectiveComponent,
  linkedAsset,
} from '../../../packages/editor/src/inspector/buildInspector';
import { selectUndoLabel } from '../../../packages/editor/src/services/documents';
import { seedDocuments, testServices, watchSaves } from '../../../packages/editor/test/services';
import { windowRegistries } from './windowRegistries';

const registries = windowRegistries();
const services = testServices({ registries });

/*
 * A mesh's material is its own, or an asset's it links: then the Inspector
 * shows the asset's values, and an edit goes to its file, as one undo step, for
 * every mesh that links it — never into the document.
 */

const stone = createMaterial('#777777');
const STONE = fixedId('asset', 'stone');
const GONE = fixedId('asset', 'gone');

/** Every promise already settled has run its callbacks: each file write asked has landed. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * The window's writes of a material, recorded rather than sent to a main
 * process, and put into the table as the service's own writes are: an undo
 * compares the file with what its step left there.
 */
const saveMaterial = vi.fn((assetId: AssetId, material: MaterialDef) => {
  seedDocuments(services.assets, materialKind, new Map(services.assets.library(materialKind).documents).set(assetId, material));
});
watchSaves(services.assets).on(materialKind, saveMaterial);

beforeEach(() => {
  saveMaterial.mockClear();
  seedDocuments(services.assets, materialKind, new Map([[STONE, stone]]));
});

/** A Cube whose Mesh links `materialId`. */
function meshLinking(materialId: AssetId | null): EntityId {
  const cube = createEntity('Cube', [{ ...createMeshComponent('box'), materialId }]);
  services.documents.load(sceneWith([cube]));
  return cube.entity.id;
}

const meshOf = (entityId: EntityId): MeshComponent =>
  assertDefined(findComponent(services.documents.content(), entityId, 'mesh'), 'its mesh');

describe('a linked material', () => {
  it('a mesh’s linked material shows its values, and keeps its edit going to its asset', async () => {
    const cube = meshLinking(STONE);

    const effective = effectiveComponent(registries, services.play, cube, meshOf(cube));
    expect(effective.type === 'mesh' && effective.material).toEqual(stone);

    editLinkedAsset(services, assertDefined(linkedAsset(registries, services.play, meshOf(cube), ['material', 'roughness']), 'the link'), 'Roughness', 0.2);
    await settle();
    expect(saveMaterial).toHaveBeenLastCalledWith(STONE, { ...stone, roughness: 0.2 });
    expect(selectUndoLabel(services.documents.store.getState())).toBe('Edit material Roughness');
    services.documents.undo();
    await settle();
    expect(saveMaterial).toHaveBeenLastCalledWith(STONE, stone);
  });

  it('a mesh whose material the project lacks shows and edits its own', () => {
    const cube = meshLinking(GONE);

    expect(linkedAsset(registries, services.play, meshOf(cube), ['material', 'roughness'])).toBeNull();
    const effective = effectiveComponent(registries, services.play, cube, meshOf(cube));
    expect(effective.type === 'mesh' && effective.material).toEqual(meshOf(cube).material);
  });

  it('is what the mesh declares: the label of its link names the edit', async () => {
    // The mesh, its link labelled otherwise: the Inspector reads the type's
    // declaration, and holds no name of its own for it.
    const finish = { ...meshType, links: meshType.links.map((link) => ({ ...link, label: 'Finish' })) };
    const using = createCoreRegistries();
    using.components.register(finish satisfies ComponentDefinition);
    const cube = meshLinking(STONE);

    const effective = effectiveComponent(using, services.play, cube, meshOf(cube));
    expect(effective.type === 'mesh' && effective.material).toEqual(stone);
    editLinkedAsset(services, assertDefined(linkedAsset(using, services.play, meshOf(cube), ['material', 'roughness']), 'the link'), 'Roughness', 0.2);
    await settle();
    expect(saveMaterial).toHaveBeenLastCalledWith(STONE, { ...stone, roughness: 0.2 });
    expect(selectUndoLabel(services.documents.store.getState())).toBe('Edit finish Roughness');
  });
});
