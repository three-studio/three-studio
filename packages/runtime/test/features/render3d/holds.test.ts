import {
  createLight,
  createMaterial,
  createMeshComponent,
  fixedId,
  materialKind,
  modelType,
  type AssetId,
} from '@three-studio/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { held } from '../../../../core/test/fixtures';
import { AssetCache } from '../../../src/assets/AssetCache';
import { LightSystem } from '../../../src/components/light/LightSystem';
import { MeshSystem } from '../../../src/components/mesh/MeshSystem';
import { ModelSystem } from '../../../src/components/model/ModelSystem';
import { filesOf, stubImages } from '../../assetFixtures';
import { systemContext } from '../../binders';
import { builtInRegistries } from '../../registries';
import { serveModels } from './modelFiles';

/*
 * A holder that forgets to give back pins its file for the life of the window:
 * the cache frees nothing something still holds. Each holder, mounted then
 * unmounted on a cache the test owns, leaves nothing held.
 */

const registries = builtInRegistries();

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a mesh, a model and a light', () => {
  it('give back every hold they took once unmounted, their textures a frame later', async () => {
    stubImages();
    const server = await serveModels();
    const [STONE, CHAIR, SHARED] = [fixedId('asset', 'stone'), fixedId('asset', 'chair'), fixedId('asset', 'shared')];
    const urls = new Map<AssetId, string>([
      [STONE, 'http://127.0.0.1/stone.png'],
      [CHAIR, server.url('chair.gltf')],
    ]);
    const assets = new AssetCache(registries, { resolver: filesOf(registries, (id) => urls.get(id) ?? null), idleBudgetBytes: 0 });
    const textured = { ...createMaterial(), colorMap: STONE, normalMap: STONE };
    const ctx = systemContext(registries, { assets, libraries: new Map([held(materialKind, new Map([[SHARED, textured]]))]) });

    // A private material's slots, a material asset's, a model and a cookie.
    const meshes = new MeshSystem();
    const own = meshes.mount(fixedId('entity', 'own'), { ...createMeshComponent('box'), material: textured }, ctx);
    const linked = meshes.mount(fixedId('entity', 'linked'), { ...createMeshComponent('box'), materialId: SHARED }, ctx);
    const models = new ModelSystem();
    const chair = models.mount(fixedId('entity', 'chair'), { ...modelType.create(), assetId: CHAIR, materialId: SHARED }, ctx);
    const lights = new LightSystem();
    const gobo = lights.mount(fixedId('entity', 'gobo'), { ...createLight('projector'), mapId: STONE }, ctx);
    await models.whenLoaded();
    // Two slots of the private material, two of the asset's — which the model
    // draws too, without a hold of its own — the model and the cookie.
    expect(assets.stats.held).toBe(6);

    meshes.unmount(own, ctx);
    meshes.unmount(linked, ctx);
    models.unmount(chair, ctx);
    lights.unmount(gobo, ctx);
    // The model is given back at once; a texture goes through the arena, since
    // the frame in flight may still be sampling it.
    expect(assets.stats.held).toBe(5);
    ctx.arena.flush();

    expect(assets.stats).toEqual({ entries: 0, held: 0, idleBytes: 0 });
  });
});
