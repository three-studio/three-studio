import {
  assertDefined,
  createEntity,
  createMeshComponent,
  defaultSettings,
  fixedId,
  modelType,
  noOverrides,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type SceneDoc,
} from '@three-studio/core';
import { World } from '@three-studio/runtime';
import { StudioTime } from '@three-studio/runtime/time/StudioTime';
import { Texture } from 'three/webgpu';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { sceneWith } from '../../core/test/fixtures';
import { serveModels, stubImages } from '../../runtime/test/assetFixtures';
import { reloadedSince } from '../src/services/assets';
import type { EditorServices } from '../src/services/services';
import { createEditorProjection } from '../src/viewport/editorProjection';
import { builtInRegistries } from './registries';
import { assetsHost, testServices } from './services';

/*
 * A file the project says has changed, from its delta to what is drawn: the
 * window's cache forgets it, then the edit view and a game under way each mount
 * again, once, what names it — and what they load is the new file, under a URL
 * no page has loaded yet.
 *
 * On the real cache and three's own loaders, in Node: the asset protocol is a
 * `fetch` that answers every model with one triangle, and the images are the
 * stand-in decoder's.
 */

const registries = builtInRegistries();
const CHAIR = fixedId('asset', 'chair');
const BRICKS = fixedId('asset', 'bricks');
const LAMP = fixedId('asset', 'lamp');
const SKY = fixedId('asset', 'sky');

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function entry(id: AssetId, kind: AssetKind, path: string, hash: string): AssetEntry {
  return {
    id,
    name: id,
    kind,
    path,
    folder: '',
    sizeBytes: 1,
    modifiedAt: 1,
    importedAt: 1,
    hash,
    settings: defaultSettings(registries, kind, path),
    importedPath: null,
  };
}

const chair = entry(CHAIR, 'model', 'assets/chair.gltf', 'a1');
const bricks = entry(BRICKS, 'texture', 'assets/bricks.png', 'b1');
const lamp = entry(LAMP, 'model', 'assets/lamp.gltf', 'c1');
const sky = entry(SKY, 'texture', 'assets/sky.png', 'd1');

const urlOf = (path: string, hash: string): string => `studio-asset://project/${path}?v=${hash}`;

/** Every model asked of the asset protocol, by URL, and every image but the triangle's own. */
async function protocol() {
  const server = await serveModels();
  const models: string[] = [];
  const read = globalThis.fetch;
  vi.stubGlobal('fetch', (input: Request) => {
    // The triangle's own buffer, written in its file.
    if (!input.url.startsWith('studio-asset:')) return read(input);
    models.push(input.url);
    return read(server.url('triangle.gltf'));
  });
  const loads = stubImages();
  return {
    models,
    images: () => loads.map(({ url }) => url).filter((url) => !url.includes('triangle.png')),
    /** The file an image drawn comes from. */
    fileOf: (image: unknown) => loads.find(({ texture }) => image instanceof Texture && image.source === texture.source)?.url,
  };
}

/** A window's two views of a scene on its one cache: the edit view's, and a game's under way. */
async function drawnTwice(services: EditorServices, scene: SceneDoc) {
  const { cache } = services.project;
  services.documents.load(scene);
  const { libraries } = services.assets.store.getState();
  const projection = createEditorProjection({
    document: services.documents.expanded().scene,
    registries,
    assets: cache,
    settings: noOverrides(),
    libraries,
    time: new StudioTime(),
    console: services.console,
  });
  const world = await World.play({ registries, time: new StudioTime(), assets: cache, libraries, document: scene, settings: noOverrides() });
  onTestFinished(() => world.dispose());
  let seen = 0;
  return {
    edit: projection.scene,
    game: world.scene,
    /** A frame of the window's: the edit view's, then the game's, as the viewport runs them. */
    frame: async () => {
      cache.beginFrame();
      projection.follow(services.documents, services.assets);
      const { reloads } = services.assets.store.getState();
      for (const id of reloadedSince(reloads, seen)) world.reloadAsset(id);
      seen = reloads.count;
      world.frame(1 / 60);
      await projection.binder.whenLoaded();
      await new Promise((resolve) => setTimeout(resolve, 0));
      // Both drawn, with what has landed.
      for (const view of [projection.world, world]) view.prepareDraw();
    },
  };
}

describe('a model and a texture changed on disk', () => {
  it('are mounted again once, in the edit view and in the game, from the new files', async () => {
    const { models, images } = await protocol();
    const host = assetsHost(() => ({ assets: [chair, bricks, lamp] }));
    const services = testServices({ registries, host: host.bridge });
    await services.assets.refresh();
    const { cache } = services.project;

    const textured = createMeshComponent('box');
    textured.material = { ...textured.material, colorMap: BRICKS };
    const scene = sceneWith([
      createEntity('Chair', [{ ...modelType.create(), assetId: CHAIR }]),
      createEntity('Wall', [textured]),
      createEntity('Lamp', [{ ...modelType.create(), assetId: LAMP }]),
    ]);
    const { frame } = await drawnTwice(services, scene);
    await frame();
    await frame();
    // One load each, which both views hold.
    expect(new Set(models)).toEqual(new Set([urlOf(chair.path, 'a1'), urlOf(lamp.path, 'c1')]));
    expect(models).toHaveLength(2);
    expect(images()).toEqual([urlOf(bricks.path, 'b1')]);
    const holdModel = vi.spyOn(cache, 'holdModel');
    const holdTexture = vi.spyOn(cache, 'holdTexture');

    host.tell({
      entries: [
        { ...chair, hash: 'a2', modifiedAt: 2 },
        { ...bricks, hash: 'b2', modifiedAt: 2 },
      ],
      reloaded: [CHAIR, BRICKS],
    });
    for (let more = 0; more < 4; more += 1) await frame();

    expect(models.slice(2)).toEqual([urlOf(chair.path, 'a2')]);
    expect(images().slice(1)).toEqual([urlOf(bricks.path, 'b2')]);
    // Once by each view, and nothing asked again of what did not change.
    expect(holdModel.mock.calls.map(([id]) => id)).toEqual([CHAIR, CHAIR]);
    expect(holdTexture.mock.calls.map(([id]) => id)).toEqual([BRICKS, BRICKS]);
    // What the files were before is let go of: one entry each, freed nowhere else.
    expect(cache.stats.entries).toBe(3);
  });

  it('reach the sky and its light too, which no component names', async () => {
    const { images, fileOf } = await protocol();
    const host = assetsHost(() => ({ assets: [sky] }));
    const services = testServices({ registries, host: host.bridge });
    await services.assets.refresh();
    const scene = sceneWith([]);
    scene.environment = { ...scene.environment, backgroundMode: 'texture', backgroundTexture: SKY, environmentMode: 'background' };
    const { edit, game, frame } = await drawnTwice(services, scene);
    const drawn = () => [edit.background, edit.environment, game.background, game.environment].map(fileOf);
    await frame();
    const before = urlOf(sky.path, 'd1');
    expect(drawn()).toEqual([before, before, before, before]);

    host.tell({ entries: [{ ...sky, hash: 'd2', modifiedAt: 2 }], reloaded: [SKY] });
    for (let more = 0; more < 4; more += 1) await frame();

    const after = urlOf(sky.path, 'd2');
    expect(drawn()).toEqual([after, after, after, after]);
    // Loaded once for both views, and the file it was let go of by both.
    expect(images()).toEqual([before, after]);
    expect(services.project.cache.stats.entries).toBe(1);
  });

  it('is what the page is shown too: a tile, a preview and a field name the file by its hash', async () => {
    const host = assetsHost(() => ({ assets: [bricks] }));
    const { assets } = testServices({ registries, host: host.bridge });
    await assets.refresh();
    const before = assertDefined(assets.resolver.url(BRICKS) ?? undefined, 'the URL');

    host.tell({ entries: [{ ...bricks, hash: 'b2' }], reloaded: [BRICKS] });

    expect(assets.resolver.url(BRICKS)).not.toBe(before);
  });
});
