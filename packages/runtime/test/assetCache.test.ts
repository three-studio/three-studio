import {
  assertDefined,
  createEntity,
  fixedId,
  modelKind,
  modelType,
  renderingBatching,
  textureKind,
  createMaterial,
  type AssetId,
  type EntityId,
  type SceneDoc,
} from '@three-studio/core';
import {
  Mesh,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  type BufferGeometry,
  type Object3D,
  type Texture,
} from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sceneWith, settingsWith } from '../../core/test/fixtures';
import { AssetCache } from '../src/assets/AssetCache';
import { SceneBinder } from '../src/SceneBinder';
import { buildMaterial } from '../src/systems/material';
import { serveModels, stubImages, type ModelServer } from './assetFixtures';
import { builtInRegistries } from './registries';
import { CameraClaims } from '../src/world/cameras';
import { SunService } from '../src/world/sun';
import { StudioTime } from '../src/time/StudioTime';

const registries = builtInRegistries();

/*
 * The project's one cache of loaded files, with three's own loaders: a glTF
 * over HTTP, and images through a stand-in for the browser's decoder.
 *
 * What it settles is ownership. Before it, each scene's cache kept every model
 * it ever loaded, Play parsed a second copy of each, and nothing freed a model's
 * textures at all — `Material.dispose` frees none, by three's own rule. Now a
 * holder takes a hold and gives it back, and the cache alone decides what to
 * free, and when.
 */

const CRATE = fixedId('asset', 'crate');
const BARREL = fixedId('asset', 'barrel');
const BRICKS = fixedId('asset', 'bricks');
const MUSIC = fixedId('asset', 'music');

/** The editor's budget: far more than a triangle. */
const ROOMY = 256 * 1024 * 1024;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A cache over two models on the server, an image and a sound, keeping this many idle bytes. */
function cacheOver(server: ModelServer | null, idleBudgetBytes: number): AssetCache {
  const urls = new Map<AssetId, string>([
    [BRICKS, 'http://127.0.0.1/bricks.png'],
    [MUSIC, 'http://127.0.0.1/music.ogg'],
  ]);
  if (server !== null) {
    urls.set(CRATE, server.url('crate.gltf'));
    urls.set(BARREL, server.url('barrel.gltf'));
  }
  return new AssetCache(registries, { resolver: { url: (id) => urls.get(id) ?? null }, idleBudgetBytes });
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
  it('is fetched once for two holds, each a clone of its own drawing the same geometry', async () => {
    stubImages();
    const server = await serveModels();
    const cache = cacheOver(server, ROOMY);

    const first = cache.holdModel(CRATE, null);
    const second = cache.holdModel(CRATE, null);
    const [a, b] = await Promise.all([first.object, second.object]);

    expect(server.requests('crate.gltf')).toBe(1);
    // Two placements are two objects, each moved on its own …
    expect(a).not.toBe(b);
    // … and one model on the GPU.
    expect(partsOf(a).geometry).toBe(partsOf(b).geometry);
    expect(cache.stats).toEqual({ entries: 1, held: 2, idleBytes: 0 });
  });

  it('stays after its last hold while it fits the budget, and comes back without a load', async () => {
    stubImages();
    const server = await serveModels();
    const cache = cacheOver(server, ROOMY);

    const first = cache.holdModel(CRATE, null);
    await first.object;
    first.dispose();
    expect(cache.stats.held).toBe(0);
    expect(cache.stats.idleBytes).toBeGreaterThan(0);

    // What an undo of a delete does: the model is still there.
    await cache.holdModel(CRATE, null).object;
    expect(server.requests('crate.gltf')).toBe(1);
    expect(cache.stats).toEqual({ entries: 1, held: 1, idleBytes: 0 });
  });

  it('goes oldest first past the budget, and is freed, textures included, at the next frame', async () => {
    stubImages();
    const server = await serveModels();
    const cache = cacheOver(server, ROOMY);

    const crate = cache.holdModel(CRATE, null);
    const crateFreed = freedOf(partsOf(await crate.object));
    crate.dispose();
    const oneModel = cache.stats.idleBytes;

    const barrel = cache.holdModel(BARREL, null);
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
    const crateAgain = cache.holdModel(CRATE, null);
    await crateAgain.object;
    expect(server.requests('crate.gltf')).toBe(2);
    crateAgain.dispose();
    expect(cache.stats).toEqual({ entries: 1, held: 0, idleBytes: oneModel });
    cache.beginFrame();
    expect(barrelFreed()).toEqual(ALL_FREED);
  });

  it('gives back once for a hold disposed twice, and never a newer load of the same file', async () => {
    stubImages();
    const server = await serveModels();
    const cache = cacheOver(server, 0);

    const kept = cache.holdModel(CRATE, null);
    const twice = cache.holdModel(CRATE, null);
    await twice.object;
    twice.dispose();
    twice.dispose();
    expect(cache.stats.held).toBe(1);

    // At a budget of 0 the last release evicts. A hold after it loads afresh,
    // and the evicted entry's holds, disposed again late, leave that load alone.
    kept.dispose();
    expect(cache.stats.entries).toBe(0);
    const fresh = cache.holdModel(CRATE, null);
    await fresh.object;
    kept.dispose();
    twice.dispose();
    expect(server.requests('crate.gltf')).toBe(2);
    expect(cache.stats).toEqual({ entries: 1, held: 1, idleBytes: 0 });
  });

  it('is fetched again by the next hold after a failed load', async () => {
    stubImages();
    const server = await serveModels();
    const cache = cacheOver(server, ROOMY);
    server.failNext('crate.gltf');

    await expect(cache.holdModel(CRATE, null).object).rejects.toThrow();
    // A failure is not kept: it would answer every later hold with itself.
    expect(cache.stats.entries).toBe(0);

    expect(await cache.holdModel(CRATE, null).object).not.toBeNull();
    expect(server.requests('crate.gltf')).toBe(2);
  });

  it('lands idle once nothing holds it, and is evicted at once at a budget of 0', async () => {
    stubImages();
    const server = await serveModels();
    const cache = cacheOver(server, 0);

    const hold = cache.holdModel(CRATE, null);
    hold.dispose();
    // Still loading: nothing to free yet, and a hold now would share the load.
    expect(cache.stats).toEqual({ entries: 1, held: 0, idleBytes: 0 });

    const freed = freedOf(partsOf(await hold.object));
    expect(cache.stats).toEqual({ entries: 0, held: 0, idleBytes: 0 });
    expect(freed()).toEqual(NOTHING_FREED);
    cache.beginFrame();
    expect(freed()).toEqual(ALL_FREED);
  });

  it('hands back one node without its descendants or its place, and null for a node the file lacks', async () => {
    stubImages();
    const server = await serveModels();
    const cache = cacheOver(server, ROOMY);

    const whole = await cache.holdModel(CRATE, null).object;
    expect(whole?.children[0]?.position.toArray()).toEqual([1, 2, 3]);

    // Each node of an unpacked model is an entity of its own, which draws its
    // children itself and carries the node's place.
    const root = await cache.holdModel(CRATE, { path: '0', name: '' }).object;
    expect(root?.children).toHaveLength(0);
    const triangle = await cache.holdModel(CRATE, { path: '0.0', name: 'Triangle' }).object;
    expect(triangle).toBeInstanceOf(Mesh);
    expect(triangle?.position.toArray()).toEqual([0, 0, 0]);
    expect(await cache.holdModel(CRATE, { path: '0.7', name: 'Nothing' }).object).toBeNull();
    expect(server.requests('crate.gltf')).toBe(1);
  });

  it('describes its nodes for a read, and holds nothing once read', async () => {
    stubImages();
    const server = await serveModels();
    const cache = cacheOver(server, ROOMY);

    const shape = await cache.modelShape(CRATE);

    expect(shape.nodes.map((node) => node.path)).toEqual(['0', '0.0']);
    expect(cache.stats.held).toBe(0);
  });
});

describe('an asset invalidated', () => {
  it('is evicted when idle, freed at the next frame, and fetched again by the next hold', async () => {
    stubImages();
    const server = await serveModels();
    const cache = cacheOver(server, ROOMY);
    const hold = cache.holdModel(CRATE, null);
    const freed = freedOf(partsOf(await hold.object));
    hold.dispose();
    expect(cache.stats.idleBytes).toBeGreaterThan(0);

    cache.invalidate(CRATE);
    expect(cache.stats).toEqual({ entries: 0, held: 0, idleBytes: 0 });
    expect(freed()).toEqual(NOTHING_FREED);
    cache.beginFrame();
    expect(freed()).toEqual(ALL_FREED);

    await cache.holdModel(CRATE, null).object;
    expect(server.requests('crate.gltf')).toBe(2);
  });

  it('is loaded afresh with its new settings by the next hold, the old copy freed at its last release', async () => {
    stubImages();
    const server = await serveModels();
    const settings = { current: modelKind.create() };
    const cache = new AssetCache(registries, {
      resolver: { url: () => server.url('crate.gltf'), settings: () => settings.current },
      idleBudgetBytes: ROOMY,
    });
    const old = cache.holdModel(CRATE, null);
    const oldObject = await old.object;
    const freed = freedOf(partsOf(oldObject));
    expect(oldObject?.scale.x).toBe(1);

    settings.current = { ...modelKind.create(), scale: 2 };
    cache.invalidate(CRATE);
    const fresh = await cache.holdModel(CRATE, null).object;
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

  it('is freed once it lands when invalidated while it loaded, and kept by none', async () => {
    const loads = stubImages({ manual: true });
    const cache = cacheOver(null, ROOMY);
    const hold = assertDefined(cache.holdTexture(BRICKS), 'a hold');
    const load = assertDefined(loads[0], 'the load');
    let freed = 0;
    load.texture.addEventListener('dispose', () => void (freed += 1));

    cache.invalidate(BRICKS);
    hold.dispose();
    load.land();
    expect(cache.stats).toEqual({ entries: 0, held: 0, idleBytes: 0 });
    cache.beginFrame();
    expect(freed).toBe(1);
  });
});

describe('an image', () => {
  it('keeps the colour space and wrapping its material chose when it lands after the material was built', () => {
    const loads = stubImages({ manual: true });
    // Data, clamped: what the asset says, which a base colour map overrides.
    const settings = { ...textureKind.create(), colorSpace: 'linear', wrap: 'clamp', generateMipmaps: false } as const;
    const cache = new AssetCache(registries, {
      resolver: { url: () => 'http://127.0.0.1/bricks.png', settings: (id) => (id === BRICKS ? settings : null) },
      idleBudgetBytes: ROOMY,
    });
    const { material } = buildMaterial({ ...createMaterial(), colorMap: BRICKS, wrap: 'repeat' }, cache);
    const map = assertDefined(material.map, 'the base colour map');

    assertDefined(loads[0], 'the load').land();

    // A material built after the image landed gets these, so one built before
    // it must too: the slot decides colour or data, the material the tiling.
    expect(map.colorSpace).toBe(SRGBColorSpace);
    expect(map.wrapS).toBe(RepeatWrapping);
    // What only the asset decides still comes from its settings.
    expect(map.generateMipmaps).toBe(false);
  });

  it('stores light as its settings say, and as its name does when it has none', () => {
    const SKY = fixedId('asset', 'sky');
    const PHOTO = fixedId('asset', 'photo');
    const urls = new Map<AssetId, string>([
      [BRICKS, 'http://127.0.0.1/gain.jpg'],
      [SKY, 'http://127.0.0.1/sky.hdr'],
      [PHOTO, 'http://127.0.0.1/photo.jpg'],
    ]);
    // An Ultra HDR image is a `.jpg`: what its bytes said at import is all that tells it from a photograph.
    const settings = { ...textureKind.create(), encoding: 'ultrahdr' } as const;
    const cache = new AssetCache(registries, {
      resolver: { url: (id) => urls.get(id) ?? null, settings: (id) => (id === BRICKS ? settings : null) },
      idleBudgetBytes: 0,
    });

    expect(cache.isLinearTexture(BRICKS)).toBe(true);
    expect(cache.isLinearTexture(SKY)).toBe(true);
    expect(cache.isLinearTexture(PHOTO)).toBe(false);
  });

  it('is decoded once for two holds, each a clone of its own sharing the image', () => {
    const loads = stubImages({ manual: true });
    const cache = cacheOver(null, 0);

    const first = assertDefined(cache.holdTexture(BRICKS), 'a hold');
    const second = assertDefined(cache.holdTexture(BRICKS), 'a hold');

    expect(loads).toHaveLength(1);
    // Tiling and colour space live on the texture, so two materials need two …
    expect(first.texture).not.toBe(second.texture);
    // … over one decoded image.
    expect(first.texture.source).toBe(second.texture.source);
  });

  it('frees its master after the last hold, at the next frame', () => {
    const loads = stubImages({ manual: true });
    const cache = cacheOver(null, 0);
    const first = assertDefined(cache.holdTexture(BRICKS), 'a hold');
    const second = assertDefined(cache.holdTexture(BRICKS), 'a hold');
    const load = assertDefined(loads[0], 'the load');
    let freed = 0;
    load.texture.addEventListener('dispose', () => void (freed += 1));
    load.land();

    first.dispose();
    expect(cache.stats).toEqual({ entries: 1, held: 1, idleBytes: 0 });
    second.dispose();
    expect(cache.stats.entries).toBe(0);
    expect(freed).toBe(0);
    cache.beginFrame();
    expect(freed).toBe(1);
  });

  it('never flags a clone for upload once its hold is gone, though the image lands after', () => {
    const loads = stubImages({ manual: true });
    const cache = cacheOver(null, 0);
    const gone = assertDefined(cache.holdTexture(BRICKS), 'a hold');
    const kept = assertDefined(cache.holdTexture(BRICKS), 'a hold');
    // Taken before the image exists: nothing to send yet.
    expect(gone.texture.version).toBe(0);

    gone.dispose();
    assertDefined(loads[0], 'the load').land();

    expect(gone.texture.version).toBe(0);
    expect(kept.texture.version).toBeGreaterThan(0);
    expect(cache.textureReady(BRICKS)).toBe(true);
  });

  it('is no hold at all for an id the project does not know', () => {
    expect(cacheOver(null, 0).holdTexture(fixedId('asset', 'gone'))).toBeNull();
  });
});

describe('a preload', () => {
  it('holds what it loaded until its hold is given back', async () => {
    stubImages();
    const server = await serveModels();
    const cache = cacheOver(server, 0);

    const model = cache.preload(CRATE);
    const image = cache.preload(BRICKS);
    await Promise.all([model.ready, image.ready]);
    expect(cache.stats).toEqual({ entries: 2, held: 2, idleBytes: 0 });

    model.dispose();
    image.dispose();
    expect(cache.stats).toEqual({ entries: 0, held: 0, idleBytes: 0 });
  });

  it('holds nothing of a kind the cache does not load, and is ready at once', async () => {
    const cache = cacheOver(null, 0);
    const sound = cache.preload(MUSIC);
    await sound.ready;
    expect(cache.stats.entries).toBe(0);
    sound.dispose();
  });
});

describe('disposing the cache', () => {
  it('frees every entry, held or idle', async () => {
    stubImages();
    const server = await serveModels();
    const cache = cacheOver(server, ROOMY);
    const held = cache.holdModel(CRATE, null);
    const heldFreed = freedOf(partsOf(await held.object));
    const idle = cache.holdModel(BARREL, null);
    const idleFreed = freedOf(partsOf(await idle.object));
    idle.dispose();

    cache.dispose();

    expect(heldFreed()).toEqual(ALL_FREED);
    expect(idleFreed()).toEqual(ALL_FREED);
    expect(cache.stats).toEqual({ entries: 0, held: 0, idleBytes: 0 });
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
    const binder = new SceneBinder({
      time: new StudioTime(),
      cameras: new CameraClaims(),
      sun: new SunService(),
      registries,
      assets: cache,
      settings: settingsWith([renderingBatching, false]),
    });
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
