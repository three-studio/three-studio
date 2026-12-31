import { createEntity, fixedId, type EntityId } from '@three-studio/core';
import {
  createLight,
  createMaterial,
  createMeshComponent,
  createMeshEntity,
  materialKind,
  modelType,
} from '@three-studio/render3d/core';
import { Color, Mesh, MeshStandardNodeMaterial, SpotLight, Texture } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import { assetEntry, drawnTwice, editViewOf } from '../../../packages/editor/test/editRig';
import type { EditorProjection } from '../../../packages/editor/src/viewport/editorProjection';
import { assetsHost, seedDocuments, testServices } from '../../../packages/editor/test/services';
import { stubImages } from '../../../packages/runtime/test/assetFixtures';
import { serveModels } from './modelFiles';
import { windowRegistries } from './windowRegistries';

/*
 * What is drawn of an asset that changes. A file the project says has changed,
 * from its delta to what is drawn: the window's cache forgets it, then the edit
 * view and a game under way each mount again, once, what names it — and what
 * they load is the new file, under a URL no page has loaded yet. A material
 * edited is worn by the meshes that name it.
 *
 * On the real cache and three's own loaders, in Node: the asset protocol is a
 * `fetch` that answers every model with one triangle, and the images are the
 * stand-in decoder's.
 */

const registries = windowRegistries();
const CHAIR = fixedId('asset', 'chair');
const BRICKS = fixedId('asset', 'bricks');
const LAMP = fixedId('asset', 'lamp');
const BRASS = fixedId('asset', 'brass');

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const chair = assetEntry(registries, CHAIR, 'model', 'assets/chair.gltf', 'a1');
const bricks = assetEntry(registries, BRICKS, 'texture', 'assets/bricks.png', 'b1');
const lamp = assetEntry(registries, LAMP, 'model', 'assets/lamp.gltf', 'c1');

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
    textured.material = { ...textured.material, colorMapId: BRICKS };
    const scene = sceneWith([
      createEntity('Chair', [{ ...modelType.create(), assetId: CHAIR }]),
      createEntity('Wall', [textured]),
      createEntity('Lamp', [{ ...modelType.create(), assetId: LAMP }]),
    ]);
    const { frame } = await drawnTwice(registries, services, scene);
    await frame();
    await frame();
    // One load each, which both views hold.
    expect(new Set(models)).toEqual(new Set([urlOf(chair.path, 'a1'), urlOf(lamp.path, 'c1')]));
    expect(models).toHaveLength(2);
    expect(images()).toEqual([urlOf(bricks.path, 'b1')]);
    const hold = vi.spyOn(cache, 'hold');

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
    expect(hold.mock.calls.map(([, id]) => id).sort()).toEqual([BRICKS, BRICKS, CHAIR, CHAIR]);
    // What the files were before is let go of: one entry each, freed nowhere else.
    expect(cache.stats.entries).toBe(3);
  });
});

/*
 * A scene drawn before the window knows an asset it names: a project opened for
 * the first time lists its assets once the copies of its large files are made,
 * and a file put back or pulled in is told later still. The box drawn for the
 * model, and the light without its image, stayed until the scene was opened again.
 */
describe('an asset that comes once what names it is drawn', () => {
  const placed = createEntity('Chair', [{ ...modelType.create(), assetId: CHAIR }]);
  const projector = createEntity('Projector', [{ ...createLight('projector'), mapId: BRICKS }]);
  const plain = createMeshComponent('box');
  const wall = createEntity('Wall', [{ ...plain, material: { ...plain.material, colorMapId: BRICKS } }]);
  const scene = () => sceneWith([placed, projector, wall]);

  /** What an entity draws: its meshes, by name, and the image its light throws or its material wears. */
  const drawnOf = (entityId: EntityId, { binder }: Pick<EditorProjection, 'binder'>) => {
    const meshes: string[] = [];
    const images: (Texture | null)[] = [];
    binder.getObject(entityId)?.traverse((object) => {
      if (object instanceof SpotLight) images.push(object.map);
      if (!(object instanceof Mesh)) return;
      meshes.push(object.name);
      if (object.material instanceof MeshStandardNodeMaterial) images.push(object.material.map);
    });
    return { meshes, images };
  };

  it('is drawn when the first list lands after the view was made', async () => {
    const { models, images } = await protocol();
    const services = testServices({ registries, host: assetsHost(() => ({ assets: [chair, bricks] })).bridge });
    services.documents.load(scene());
    const { projection, follow } = editViewOf(registries, services);
    await follow();
    expect(drawnOf(placed.entity.id, projection).meshes).toEqual(['Missing model']);
    expect(drawnOf(projector.entity.id, projection).images).toEqual([null]);
    expect(drawnOf(wall.entity.id, projection).images).toEqual([null]);

    await services.assets.refresh();
    await follow();

    expect(drawnOf(placed.entity.id, projection).meshes).toEqual(['Triangle']);
    expect(drawnOf(projector.entity.id, projection).images).toEqual([expect.any(Texture)]);
    expect(drawnOf(wall.entity.id, projection).images).toEqual([expect.any(Texture)]);
    expect(models).toEqual([urlOf(chair.path, 'a1')]);
    expect(images()).toEqual([urlOf(bricks.path, 'b1')]);
  });

  it('is drawn when it is told later, in the edit view and in a game under way', async () => {
    const { models } = await protocol();
    const host = assetsHost(() => ({ assets: [bricks] }));
    const services = testServices({ registries, host: host.bridge });
    await services.assets.refresh();
    const { edit, game, frame } = await drawnTwice(registries, services, scene());
    const drawn = () => [edit, game].map((view) => view.getObjectByName('Missing model') === undefined);
    await frame();
    expect(drawn()).toEqual([false, false]);

    host.tell({ entries: [chair] });
    for (let more = 0; more < 4; more += 1) await frame();

    expect(drawn()).toEqual([true, true]);
    expect([edit, game].map((view) => view.getObjectByName('Triangle') !== undefined)).toEqual([true, true]);
    expect(models).toEqual([urlOf(chair.path, 'a1')]);
  });

  it('is mounted once by a view made after the list', async () => {
    await protocol();
    const services = testServices({ registries, host: assetsHost(() => ({ assets: [chair, bricks] })).bridge });
    await services.assets.refresh();
    const hold = vi.spyOn(services.project.cache, 'hold');
    services.documents.load(scene());

    const { follow } = editViewOf(registries, services);
    await follow();

    expect(hold.mock.calls.map(([, id]) => id).sort()).toEqual([BRICKS, BRICKS, CHAIR]);
  });
});

describe('a material whose values change', () => {
  it('is worn by what names it, and no entity is read again', async () => {
    const linked = createEntity('Linked', [{ ...createMeshComponent('box'), materialId: BRASS }]);
    const services = testServices({ registries });
    services.documents.load(sceneWith([linked, createMeshEntity('box')]));
    const { projection, follow } = editViewOf(registries, services);
    await follow();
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
