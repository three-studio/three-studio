import { assertDefined, createEntity, fixedId, type AssetId, type EntityId, type SceneDoc } from '@three-studio/core';
import { modelKind, modelType, renderingBatching } from '@three-studio/render3d/core';
import { holdModel, modelShape } from '@three-studio/render3d/runtime';
import { AssetCache, SceneBinder } from '@three-studio/runtime';
import { Mesh, MeshStandardMaterial, type BufferGeometry, type Object3D, type Texture } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sceneWith, settingsWith } from '../../../packages/core/test/fixtures';
import { filesOf, stubImages } from '../../../packages/runtime/test/assetFixtures';
import { binderOptions } from '../../../packages/runtime/test/binders';
import { serveModels, type ModelServer } from './modelFiles';
import { gameRegistries } from './registries';

const registries = gameRegistries();

/*
 * A model, read by three's own loader from a glTF over HTTP, its image through a
 * stand-in for the browser's decoder: what every placement of it shares, what is
 * each one's own, and what freeing it gives back — its textures by name, since
 * `Material.dispose` frees none, by three's own rule.
 */

const CRATE = fixedId('asset', 'crate');
const BARREL = fixedId('asset', 'barrel');

/** The editor's budget: far more than a triangle. */
const ROOMY = 256 * 1024 * 1024;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A cache over two models on the server, keeping this many idle bytes. */
function cacheOver(server: ModelServer, idleBudgetBytes: number): AssetCache {
  const urls = new Map<AssetId, string>([
    [CRATE, server.url('crate.gltf')],
    [BARREL, server.url('barrel.gltf')],
  ]);
  return new AssetCache(registries, { resolver: filesOf(registries, (id) => urls.get(id) ?? null), idleBudgetBytes });
}

interface Parts {
  readonly geometry: BufferGeometry;
  readonly material: MeshStandardMaterial;
  readonly texture: Texture;
}

/** What a placement of the triangle draws with: the master's own, shared by every clone. */
function partsOf(object: Object3D | null): Parts {
  const meshes: Mesh[] = [];
  object?.traverse((child) => {
    if (child instanceof Mesh) meshes.push(child);
  });
  const { geometry, material } = assertDefined(meshes[0], 'the triangle');
  if (!(material instanceof MeshStandardMaterial)) throw new Error('the triangle draws no standard material');
  return { geometry, material, texture: assertDefined(material.map, "the triangle's image") };
}

/** How many times each part has been freed, read when asked. */
function freedOf(parts: Parts): () => { geometry: number; material: number; texture: number } {
  const counts = { geometry: 0, material: 0, texture: 0 };
  parts.geometry.addEventListener('dispose', () => void (counts.geometry += 1));
  parts.material.addEventListener('dispose', () => void (counts.material += 1));
  parts.texture.addEventListener('dispose', () => void (counts.texture += 1));
  return () => ({ ...counts });
}

const NOTHING_FREED = { geometry: 0, material: 0, texture: 0 };
const ALL_FREED = { geometry: 1, material: 1, texture: 1 };

describe('a model', () => {
  it('is fetched once for two placements, each a clone of its own drawing the same geometry', async () => {
    stubImages();
    const server = await serveModels();
    const cache = cacheOver(server, ROOMY);

    const first = holdModel(cache, CRATE, null);
    const second = holdModel(cache, CRATE, null);
    const [a, b] = await Promise.all([first.object, second.object]);

    expect(server.requests('crate.gltf')).toBe(1);
    // Two placements are two objects, each moved on its own …
    expect(a).not.toBe(b);
    // … and one model on the GPU.
    expect(partsOf(a).geometry).toBe(partsOf(b).geometry);
    expect(cache.stats).toEqual({ entries: 1, held: 2, idleBytes: 0 });
  });

  it('is there at once when its file is, whole or one node of it', async () => {
    stubImages();
    const server = await serveModels();
    const cache = cacheOver(server, ROOMY);
    const first = holdModel(cache, CRATE, null);
    expect(first.landed).toBeNull();
    const drawn = await first.object;
    first.dispose();

    // What an undo of a delete, or a second placement, does: nothing to wait for.
    const again = holdModel(cache, CRATE, null);
    expect(partsOf(again.landed).geometry).toBe(partsOf(drawn).geometry);
    // The same clone, however it is asked for.
    expect(await again.object).toBe(again.landed);
    expect(holdModel(cache, CRATE, { path: '0.0.0', name: 'Triangle' }).landed).toBeInstanceOf(Mesh);
    expect(server.requests('crate.gltf')).toBe(1);
  });

  it('goes oldest first past the budget, and is freed, textures included, at the next frame', async () => {
    stubImages();
    const server = await serveModels();
    const cache = cacheOver(server, ROOMY);

    const crate = holdModel(cache, CRATE, null);
    const crateFreed = freedOf(partsOf(await crate.object));
    crate.dispose();
    const oneModel = cache.stats.idleBytes;

    const barrel = holdModel(cache, BARREL, null);
    const barrelFreed = freedOf(partsOf(await barrel.object));
    barrel.dispose();
    expect(cache.stats.idleBytes).toBe(2 * oneModel);

    // A lower budget evicts at once, the oldest release first …
    cache.setIdleBudgetBytes(1.5 * oneModel);
    expect(cache.stats).toEqual({ entries: 1, held: 0, idleBytes: oneModel });
    // … and frees nothing yet: the frame in flight may still be drawing it.
    expect(crateFreed()).toEqual(NOTHING_FREED);
    cache.beginFrame();
    expect(crateFreed()).toEqual(ALL_FREED);
    expect(barrelFreed()).toEqual(NOTHING_FREED);

    // Evicted means gone: the next hold fetches it again. And a release that
    // takes the idle bytes past the budget evicts there and then.
    const crateAgain = holdModel(cache, CRATE, null);
    await crateAgain.object;
    expect(server.requests('crate.gltf')).toBe(2);
    crateAgain.dispose();
    expect(cache.stats).toEqual({ entries: 1, held: 0, idleBytes: oneModel });
    cache.beginFrame();
    expect(barrelFreed()).toEqual(ALL_FREED);
  });

  it('is nothing when its file cannot be read, which is said once, and read again by the next hold', async () => {
    stubImages();
    const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const server = await serveModels();
    const cache = cacheOver(server, ROOMY);
    server.failNext('crate.gltf');

    const holds = [holdModel(cache, CRATE, null), holdModel(cache, CRATE, { path: '0.0.0', name: 'Triangle' })];
    expect(await Promise.all(holds.map(({ object }) => object))).toEqual([null, null]);
    expect(said.mock.calls.map(([line]) => line)).toEqual(['[assets] could not load crate']);

    expect(await holdModel(cache, CRATE, null).object).not.toBeNull();
    expect(server.requests('crate.gltf')).toBe(2);
  });

  it('hands back one node without its descendants or its place, and null for a node the file lacks', async () => {
    stubImages();
    const server = await serveModels();
    const cache = cacheOver(server, ROOMY);

    const whole = await holdModel(cache, CRATE, null).object;
    // Under what carries its import's scale and up axis, the file's own scene.
    expect(whole?.children[0]?.children[0]?.position.toArray()).toEqual([1, 2, 3]);

    // Each node of an unpacked model is an entity of its own, which draws its
    // children itself and carries the node's place.
    const root = await holdModel(cache, CRATE, { path: '0', name: '' }).object;
    expect(root?.children).toHaveLength(0);
    const triangle = await holdModel(cache, CRATE, { path: '0.0.0', name: 'Triangle' }).object;
    expect(triangle).toBeInstanceOf(Mesh);
    expect(triangle?.position.toArray()).toEqual([0, 0, 0]);
    const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await holdModel(cache, CRATE, { path: '0.0.7', name: 'Nothing' }).object).toBeNull();
    expect(said.mock.calls).toEqual([['[assets] crate has no node "0.0.7" (Nothing); nothing drawn.']]);
    expect(server.requests('crate.gltf')).toBe(1);
  });

  it('describes its nodes for a read, and holds nothing once read', async () => {
    stubImages();
    const server = await serveModels();
    const cache = cacheOver(server, ROOMY);

    const shape = await modelShape(cache, CRATE);

    expect(shape?.nodes.map((node) => node.path)).toEqual(['0', '0.0', '0.0.0']);
    expect(cache.stats.held).toBe(0);

    // One that cannot be read has no shape, and is held by nothing either.
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    server.failNext('barrel.gltf');
    expect(await modelShape(cache, BARREL)).toBeNull();
    expect(cache.stats).toMatchObject({ entries: 1, held: 0 });
  });

  it('is loaded afresh with its new settings by the next hold, the old copy freed at its last release', async () => {
    stubImages();
    const server = await serveModels();
    const settings = { current: modelKind.create() };
    const cache = new AssetCache(registries, {
      resolver: { url: () => server.url('crate.gltf'), settings: () => settings.current },
      idleBudgetBytes: ROOMY,
    });
    const old = holdModel(cache, CRATE, null);
    const oldObject = await old.object;
    const freed = freedOf(partsOf(oldObject));
    expect(oldObject?.scale.x).toBe(1);

    settings.current = { ...modelKind.create(), scale: 2 };
    cache.invalidate(CRATE);
    const fresh = await holdModel(cache, CRATE, null).object;
    expect(server.requests('crate.gltf')).toBe(2);
    expect(fresh?.scale.x).toBe(2);

    // Held, it stays until its holder lets go — then at the next frame, never idle.
    cache.beginFrame();
    expect(freed()).toEqual(NOTHING_FREED);
    old.dispose();
    expect(cache.stats).toEqual({ entries: 1, held: 1, idleBytes: 0 });
    cache.beginFrame();
    expect(freed()).toEqual(ALL_FREED);
  });
});

/*
 * The edit view and Play are two worlds drawing one project: two binders on
 * the window's one cache. What a world cannot change of a model — its geometry,
 * its images — is the project's and shared; what it can — its materials, which
 * a script reaches through its entity's object — is each world's own copy, so
 * a tint in Play never lands in the edit view.
 */
describe('two worlds on one cache', () => {
  /** A world drawing a scene, as the edit view's binder or Play's would. */
  async function world(cache: AssetCache, scene: SceneDoc): Promise<SceneBinder> {
    const binder = new SceneBinder(
      binderOptions(registries, { assets: cache, settings: settingsWith([renderingBatching, false]) }),
    );
    binder.sync(scene);
    await binder.whenLoaded();
    return binder;
  }

  /** The triangle a world drew for an entity. */
  function drawnBy(binder: SceneBinder, entityId: EntityId): Parts {
    return partsOf(binder.getObject(entityId) ?? null);
  }

  const chair = createEntity('Chair', [{ ...modelType.create(), assetId: CRATE }]);
  const stool = createEntity('Stool', [{ ...modelType.create(), assetId: CRATE }]);

  it('load the file once, and draw its geometry and images with materials of their own', async () => {
    stubImages();
    const server = await serveModels();
    const cache = cacheOver(server, 0);
    const scene = sceneWith([chair, stool]);

    const edit = await world(cache, scene);
    const play = await world(cache, scene);

    expect(server.requests('crate.gltf')).toBe(1);
    expect(cache.stats).toEqual({ entries: 1, held: 4, idleBytes: 0 });
    const edited = drawnBy(edit, chair.entity.id);
    const played = drawnBy(play, chair.entity.id);
    expect(played.geometry).toBe(edited.geometry);
    expect(played.texture).toBe(edited.texture);
    expect(played.material).not.toBe(edited.material);
    // Two placements in one world share that world's copies.
    expect(drawnBy(play, stool.entity.id).material).toBe(played.material);
    expect(drawnBy(edit, stool.entity.id).material).toBe(edited.material);

    // A script tinting the game's chair tints the game's, and the edit view's stays.
    played.material.color.set('#ff0000');
    expect(edited.material.color.getHexString()).toBe('ffffff');
  });

  it('keep the file for the world still drawing it, and give it back with the last', async () => {
    stubImages();
    const server = await serveModels();
    const cache = cacheOver(server, 0);
    const scene = sceneWith([chair]);
    const edit = await world(cache, scene);
    const play = await world(cache, scene);
    const edited = drawnBy(edit, chair.entity.id);
    let editCopyFreed = 0;
    edited.material.addEventListener('dispose', () => void (editCopyFreed += 1));
    let geometryFreed = 0;
    edited.geometry.addEventListener('dispose', () => void (geometryFreed += 1));

    // Stop: the game's world goes, its copies with it.
    play.dispose();
    expect(cache.beginFrame()).toBe(0);
    expect(cache.stats).toEqual({ entries: 1, held: 1, idleBytes: 0 });
    expect(editCopyFreed).toBe(0);
    expect(geometryFreed).toBe(0);

    edit.dispose();
    expect(cache.stats.held).toBe(0);
    expect(cache.beginFrame()).toBe(1);
    expect(editCopyFreed).toBe(1);
    expect(geometryFreed).toBe(1);
  });

  it('give the file back when the entity drawing it is deleted', async () => {
    stubImages();
    const server = await serveModels();
    const cache = cacheOver(server, ROOMY);
    const edit = await world(cache, sceneWith([chair]));
    expect(cache.stats.held).toBe(1);

    edit.sync(sceneWith([]));

    expect(cache.stats.held).toBe(0);
    // Kept within the editor's budget, for an undo.
    expect(cache.stats.entries).toBe(1);
    edit.dispose();
  });
});
