import {
  createEntity,
  createLightEntity,
  createMaterial,
  createMeshComponent,
  createMeshEntity,
  defaultSettings,
  emptyManifest,
  fixedId,
  modelType,
  noOverrides,
  type AssetEntry,
  type AssetId,
  type EntityId,
  type SceneDoc,
  materialKind,
  prefabKind,
} from '@three-studio/core';
import { AssetCache } from '@three-studio/runtime/assets/AssetCache';
import { StudioTime } from '@three-studio/runtime/time/StudioTime';
import { Color, Mesh } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prefabWith, sceneWith } from '../../core/test/fixtures';
import { serveModels } from '../../runtime/test/assetFixtures';
import type { EditorServices } from '../src/services/services';
import { createEditorProjection, type EditorProjection } from '../src/viewport/editorProjection';
import { builtInRegistries } from './registries';
import { savingInto, seed, testHost, testServices, seedDocuments } from './services';

/*
 * The edit world follows the window's active document: a prefab opened or
 * left, another scene loaded in place. Without a reload between two scenes,
 * nothing frees what the scene left behind but the projection letting go of
 * it, so what it holds after ten switches is checked here, in Node, on the
 * real binder and the real cache.
 */

/*
 * three's render lists, which only a renderer has: the projection here has
 * none, so what is checked is when it asks for them to be forgotten.
 */
const forgetRenderLists = vi.hoisted(() => vi.fn());
vi.mock('@three-studio/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@three-studio/runtime')>()),
  forgetRenderLists,
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  forgetRenderLists.mockClear();
});

const registries = builtInRegistries();

const CHAIR = fixedId('asset', 'chair');
const TABLE = fixedId('asset', 'table');
const CRATE = fixedId('asset', 'crate');
const BRASS = fixedId('asset', 'brass');
/** Room for both models idle, which the served triangle fits many times over. */
const IDLE_BUDGET = 1_000_000;

function prefabEntry(id: AssetId, name: string): AssetEntry {
  const path = `assets/prefabs/${name}.prefab.json`;
  return {
    id,
    name,
    kind: 'prefab',
    path,
    folder: 'prefabs',
    sizeBytes: 1,
    modifiedAt: 1,
    importedAt: 1,
    hash: 'h',
    settings: defaultSettings(registries, 'prefab', path),
    importedPath: null,
  };
}

const modelEntity = (name: string, assetId: AssetId) => createEntity(name, [{ ...modelType.create(), assetId }]);

/** A window's documents and libraries, the project's cache over a server of models, and the edit view's projection of `scene`. */
async function editViewOf(scene: SceneDoc): Promise<{
  services: EditorServices;
  cache: AssetCache;
  projection: EditorProjection;
  follow: () => Promise<void>;
}> {
  const server = await serveModels();
  const host = testHost({ 'assets:saveDocument': savingInto(() => services.assets) });
  const services: EditorServices = testServices({ registries, host: host.bridge });
  const cache = new AssetCache(registries, {
    resolver: { url: (id) => (id === CHAIR || id === TABLE ? server.url(`${id}.gltf`) : null) },
    idleBudgetBytes: IDLE_BUDGET,
  });
  services.documents.load(scene);
  const projection = createEditorProjection({
    document: services.documents.expanded().scene,
    registries,
    assets: cache,
    settings: noOverrides(),
    libraries: services.assets.store.getState().libraries,
    time: new StudioTime(),
    console: services.console,
  });
  // A frame of the viewport's, with what it loads landed.
  const follow = async () => {
    projection.follow(services.documents, services.assets);
    await projection.binder.whenLoaded();
  };
  await follow();
  return { services, cache, projection, follow };
}

const drawn = (projection: EditorProjection, id: EntityId) => projection.binder.getObject(id) !== undefined;

describe('the edit world following the active document', () => {
  it('draws a prefab opened, and the scene again once it is left', async () => {
    const cube = createMeshEntity('box');
    const root = createMeshEntity('sphere');
    const { services, projection, follow } = await editViewOf(sceneWith([cube]));
    seed(services.assets.store, { manifest: { ...emptyManifest(), assets: [prefabEntry(CRATE, 'Crate')] } });
    seedDocuments(services.assets, prefabKind, new Map([[CRATE, { ...prefabWith('Crate', [root], root.entity.id), id: CRATE }]]));

    services.documents.openPrefab(CRATE);
    await follow();
    expect(drawn(projection, root.entity.id)).toBe(true);
    expect(drawn(projection, cube.entity.id)).toBe(false);

    await services.documents.closePrefabs();
    await follow();
    expect(drawn(projection, cube.entity.id)).toBe(true);
    expect(drawn(projection, root.entity.id)).toBe(false);
  });

  it('holds only the scene shown after ten switches, what the other left kept idle within the budget', async () => {
    const chair = modelEntity('Chair', CHAIR);
    const table = modelEntity('Table', TABLE);
    const lamp = createLightEntity('point');
    const a = sceneWith([chair]);
    const b = sceneWith([table, lamp]);
    const { services, cache, projection, follow } = await editViewOf(a);
    expect(cache.stats.held).toBe(1);

    for (let switches = 0; switches < 10; switches++) {
      services.documents.load(switches % 2 === 0 ? b : a);
      await follow();
    }

    // Ten switches end on `a`, the scene the projection was built with.
    expect(drawn(projection, chair.entity.id)).toBe(true);
    expect(drawn(projection, table.entity.id)).toBe(false);
    expect(drawn(projection, lamp.entity.id)).toBe(false);
    expect(projection.binder.root.children).toHaveLength(1);
    expect(cache.stats).toMatchObject({ entries: 2, held: 1 });
    expect(cache.stats.idleBytes).toBeGreaterThan(0);
    expect(cache.stats.idleBytes).toBeLessThanOrEqual(IDLE_BUDGET);

    // And the fallback pair follows the lights of the scene shown.
    expect(projection.fallbackLighting.visible).toBe(true);
    services.documents.load(b);
    expect(projection.follow(services.documents, services.assets)).toBe(true);
    expect(projection.fallbackLighting.visible).toBe(false);
  });

  it("forgets three's render lists after a full pass, and never after an edit", async () => {
    const sun = createLightEntity('directional');
    const { services, follow } = await editViewOf(sceneWith([sun]));
    forgetRenderLists.mockClear();

    services.documents.mutate('Move Sun', (draft) => {
      const entity = draft.entities.get(sun.entity.id);
      if (entity) entity.transform.position[0] = 4;
    });
    await follow();
    expect(forgetRenderLists).not.toHaveBeenCalled();

    // Another scene in place: the sun leaves, and with it the only pass that
    // ever drew its shadow list again.
    services.documents.load(sceneWith([createMeshEntity('box')]));
    await follow();
    expect(forgetRenderLists).toHaveBeenCalledTimes(1);
  });

  it('draws an environment edited, which no entity holds', async () => {
    const { services, projection, follow } = await editViewOf(sceneWith([createMeshEntity('box')]));
    const drawn = () => {
      projection.world.prepareDraw();
      return projection.scene.background;
    };
    expect(drawn()).not.toMatchObject(new Color('#102030'));

    services.documents.mutate('Edit Background', (draft) => {
      draft.environment.background = '#102030';
    });
    await follow();
    expect(drawn()).toMatchObject(new Color('#102030'));
  });

  it('has what names a material wear it when the table changes, and reads no entity again', async () => {
    const linked = createEntity('Linked', [{ ...createMeshComponent('box'), materialId: BRASS }]);
    const { services, projection, follow } = await editViewOf(sceneWith([linked, createMeshEntity('box')]));
    const sync = vi.spyOn(projection.binder, 'sync');
    const worn = () => {
      const [mesh] = projection.binder.getObject(linked.entity.id)?.children ?? [];
      return mesh instanceof Mesh ? mesh.material : undefined;
    };
    const own = worn();

    seedDocuments(services.assets, materialKind, new Map([[BRASS, createMaterial('#b58a3c')]]));
    await follow();

    expect(worn()).not.toBe(own);
    expect(worn()).toMatchObject({ color: new Color('#b58a3c') });
    expect(sync.mock.calls.map(([, dirty]) => dirty)).toEqual([new Set()]);
  });
});
