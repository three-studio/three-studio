import {
  createEntity,
  emptyManifest,
  fixedId,
  type AssetId,
  type EntityId,
  type SceneDoc,
  prefabKind,
} from '@three-studio/core';
import { AssetCache } from '@three-studio/runtime/assets/AssetCache';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { beaconType, boxEntity } from '../../../test/samples/core';
import { prefabWith, sceneWith } from '../../core/test/fixtures';
import { signalFiles, stubFiles } from '../../runtime/test/assetFixtures';
import type { EditorServices } from '../src/services/services';
import type { EditorProjection } from '../src/viewport/editorProjection';
import { assetEntry, editViewOf } from './editRig';
import { sampledRegistries } from './registries';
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
  forgetRenderLists.mockClear();
});

const registries = sampledRegistries();

const HORN = fixedId('asset', 'horn');
const BELL = fixedId('asset', 'bell');
const CRATE = fixedId('asset', 'crate');
/** Room for both signals idle, each of which weighs one byte. */
const IDLE_BUDGET = 2;

const beaconOf = (name: string, signalId: AssetId) => createEntity(name, [{ ...beaconType.create(), signalId }]);

/** A window's documents and libraries, the project's cache over its files, and the edit view's projection of `scene`. */
async function viewOf(scene: SceneDoc): Promise<{
  services: EditorServices;
  cache: AssetCache;
  projection: EditorProjection;
  follow: () => Promise<void>;
}> {
  stubFiles();
  const host = testHost({ 'assets:saveDocument': savingInto(() => services.assets) });
  const services: EditorServices = testServices({ registries, host: host.bridge });
  const cache = new AssetCache(registries, { resolver: signalFiles(), idleBudgetBytes: IDLE_BUDGET });
  services.documents.load(scene);
  const { projection, follow } = editViewOf(registries, services, { assets: cache });
  await follow();
  return { services, cache, projection, follow };
}

const drawn = (projection: EditorProjection, id: EntityId) => projection.binder.getObject(id) !== undefined;

describe('the edit world following the active document', () => {
  it('draws a prefab opened, and the scene again once it is left', async () => {
    const cube = boxEntity();
    const root = boxEntity();
    const { services, projection, follow } = await viewOf(sceneWith([cube]));
    seed(services.assets.store, { manifest: { ...emptyManifest(), assets: [assetEntry(registries, CRATE, 'prefab', 'assets/prefabs/Crate.prefab.json')] } });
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
    const horn = beaconOf('Horn', HORN);
    const bell = beaconOf('Bell', BELL);
    const crate = boxEntity();
    const a = sceneWith([horn]);
    const b = sceneWith([bell, crate]);
    const { services, cache, projection, follow } = await viewOf(a);
    expect(cache.stats.held).toBe(1);

    for (let switches = 0; switches < 10; switches++) {
      services.documents.load(switches % 2 === 0 ? b : a);
      await follow();
    }

    // Ten switches end on `a`, the scene the projection was built with.
    expect(drawn(projection, horn.entity.id)).toBe(true);
    expect(drawn(projection, bell.entity.id)).toBe(false);
    expect(drawn(projection, crate.entity.id)).toBe(false);
    expect(projection.binder.root.children).toHaveLength(1);
    expect(cache.stats).toMatchObject({ entries: 2, held: 1 });
    expect(cache.stats.idleBytes).toBeGreaterThan(0);
    expect(cache.stats.idleBytes).toBeLessThanOrEqual(IDLE_BUDGET);
  });

  it("forgets three's render lists after a full pass, and never after an edit", async () => {
    const crate = boxEntity();
    const { services, follow } = await viewOf(sceneWith([crate]));
    forgetRenderLists.mockClear();

    services.documents.mutate('Move Crate', (draft) => {
      const entity = draft.entities.get(crate.entity.id);
      if (entity) entity.transform.position[0] = 4;
    });
    await follow();
    expect(forgetRenderLists).not.toHaveBeenCalled();

    // Another scene in place: what leaves may be a light, and with it the only
    // pass that ever drew its shadow list again.
    services.documents.load(sceneWith([boxEntity()]));
    await follow();
    expect(forgetRenderLists).toHaveBeenCalledTimes(1);
  });
});
