import {
  assertDefined,
  createEntity,
  documentsOf,
  fixedId,
  noOverrides,
  type AssetId,
  type EntityId,
  type EntityTemplate,
} from '@three-studio/core';
import {
  createMaterial,
  createMeshEntity,
  materialKind,
  modelType,
  type MaterialDef,
} from '@three-studio/render3d/core';
import { AssetCache, NULL_ASSET_RESOLVER, SceneBinder, StudioTime, World } from '@three-studio/runtime';
import { Color, Mesh, type Material } from 'three/webgpu';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { held, sceneWith } from '../../../packages/core/test/fixtures';
import { filesOf, stubImages } from '../../../packages/runtime/test/assetFixtures';
import { binderOptions } from '../../../packages/runtime/test/binders';
import { materialsOf } from '../src/runtime/materials';
import { MeshSystem } from '../src/runtime/mesh/system';
import { serveModels } from './modelFiles';
import { gameRegistries } from './registries';

/*
 * A material of the project is built once, and what wears it holds it: told
 * when it becomes another, or none, and never for a colour.
 */

const registries = gameRegistries();

const STONE = fixedId('asset', 'stone');
const BRASS = fixedId('asset', 'brass');
const BRICKS = fixedId('asset', 'bricks');
const TILES = fixedId('asset', 'tiles');
const CHAIR = fixedId('asset', 'chair');

const ROUGH = createMaterial('#777777');

/** The project's materials, as its libraries hold them. */
const project = (...entries: readonly (readonly [AssetId, MaterialDef])[]) => new Map([held(materialKind, new Map(entries))]);

/** A box that names a material of the project, over values of its own. */
function box(own: string, materialId: AssetId | null = STONE): EntityTemplate {
  const template = createMeshEntity('box');
  return {
    ...template,
    components: template.components.map((component) =>
      component.type === 'mesh' ? { ...component, materialId, material: createMaterial(own) } : component,
    ),
  };
}

function binderOn(assets?: AssetCache): SceneBinder {
  const binder = new SceneBinder(binderOptions(registries, assets === undefined ? {} : { assets }));
  onTestFinished(() => binder.dispose());
  return binder;
}

/** What an entity's one mesh wears. */
function wornBy(binder: SceneBinder, entityId: EntityId): Material {
  const found: Mesh[] = [];
  binder.getObject(entityId)?.traverse((object) => {
    if (object instanceof Mesh) found.push(object);
  });
  const { material } = assertDefined(found[0], `the mesh of ${entityId}`);
  if (Array.isArray(material)) throw new Error(`${entityId} wears several materials`);
  return material;
}

function colourOf(binder: SceneBinder, { entity }: EntityTemplate): string {
  const material = wornBy(binder, entity.id);
  if (!('color' in material && material.color instanceof Color)) throw new Error(`${entity.id} wears no colour`);
  return `#${material.color.getHexString()}`;
}

describe('a mesh that names a material the project lacks', () => {
  it('draws its own values, whatever another that names it draws', () => {
    const boxes = [box('#ff0000'), box('#00ff00')];
    const binder = binderOn();

    binder.sync(sceneWith(boxes));

    expect(boxes.map((template) => colourOf(binder, template))).toEqual(['#ff0000', '#00ff00']);
  });

  it('wears it once it is there, its own values again once it is deleted, and it again once back', () => {
    const boxes = [box('#ff0000'), box('#00ff00')];
    const binder = binderOn();
    binder.sync(sceneWith(boxes));
    const drawn = () => boxes.map((template) => colourOf(binder, template));

    binder.setLibraries(project([STONE, ROUGH]));
    expect(drawn()).toEqual(['#777777', '#777777']);
    expect(new Set(boxes.map(({ entity }) => wornBy(binder, entity.id))).size).toBe(1);

    binder.setLibraries(project());
    expect(drawn()).toEqual(['#ff0000', '#00ff00']);

    binder.setLibraries(project([STONE, ROUGH]));
    expect(drawn()).toEqual(['#777777', '#777777']);
  });
});

describe('a model that names a material of the project', () => {
  it('wears it whenever it comes, and its file’s own once it is gone', async () => {
    stubImages();
    const server = await serveModels();
    const assets = new AssetCache(registries, { resolver: filesOf(registries, () => server.url('chair.gltf')), idleBudgetBytes: 0 });
    const chair = createEntity('Chair', [{ ...modelType.create(), assetId: CHAIR, materialId: STONE }]);
    const binder = binderOn(assets);
    binder.sync(sceneWith([chair]));
    await binder.whenLoaded();
    const own = wornBy(binder, chair.entity.id);

    binder.setLibraries(project([STONE, ROUGH]));
    expect(colourOf(binder, chair)).toBe('#777777');

    binder.setLibraries(project());
    expect(wornBy(binder, chair.entity.id)).toBe(own);
  });
});

describe('a material of the project that is edited', () => {
  it('has its colour written in place, and nothing that wears it read again', () => {
    const boxes = [box('#ff0000'), box('#00ff00')];
    const binder = binderOn();
    binder.setLibraries(project([STONE, ROUGH], [BRASS, createMaterial('#b58a3c')]));
    binder.sync(sceneWith(boxes));
    const [worn] = boxes.map(({ entity }) => wornBy(binder, entity.id));
    const read = vi.spyOn(MeshSystem.prototype, 'patch');
    onTestFinished(() => read.mockRestore());

    binder.setLibraries(project([STONE, { ...ROUGH, color: '#0000ff' }], [BRASS, createMaterial('#ffd700')]));

    // The brass, which nothing wears, is not built.
    expect(materialsOf(binder.context).size).toBe(1);
    expect(boxes.map((template) => colourOf(binder, template))).toEqual(['#0000ff', '#0000ff']);
    expect(boxes.map(({ entity }) => wornBy(binder, entity.id))).toEqual([worn, worn]);
    expect(read).not.toHaveBeenCalled();
  });

  it('is drawn with the values a running game plays it with, by what already wears it and by what comes, and nowhere else', async () => {
    const boxes = [box('#ff0000'), box('#00ff00')];
    const libraries = project([STONE, ROUGH]);
    const options = {
      time: new StudioTime(),
      document: sceneWith(boxes),
      registries,
      assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
      settings: noOverrides(),
      libraries,
    };
    const edited = World.edit(options);
    onTestFinished(() => edited.dispose());
    const world = await World.play(options);
    onTestFinished(() => world.dispose());

    world.setAssetValues(STONE, { ...ROUGH, color: '#0000ff' });
    const late = box('#ffffff');
    world.spawn(late);

    expect([...boxes, late].map((template) => colourOf(world.binder, template))).toEqual(['#0000ff', '#0000ff', '#0000ff']);
    expect(boxes.map((template) => colourOf(edited.binder, template))).toEqual(['#777777', '#777777']);
    expect(documentsOf(libraries, materialKind).get(STONE)).toBe(ROUGH);
  });

  it('is built again for another map, once for all that wear it, and the one before freed a frame later', () => {
    stubImages();
    const urls = new Map([
      [BRICKS, 'http://127.0.0.1/bricks.png'],
      [TILES, 'http://127.0.0.1/tiles.png'],
    ]);
    const assets = new AssetCache(registries, { resolver: filesOf(registries, (id) => urls.get(id) ?? null), idleBudgetBytes: 0 });
    const boxes = [box('#ff0000'), box('#00ff00'), box('#0000ff')];
    const binder = binderOn(assets);
    binder.setLibraries(project([STONE, { ...ROUGH, colorMapId: BRICKS }]));
    binder.sync(sceneWith(boxes));
    const worn = () => new Set(boxes.map(({ entity }) => wornBy(binder, entity.id)));
    const [before] = worn();
    let freed = 0;
    assertDefined(before, 'the material worn').addEventListener('dispose', () => (freed += 1));

    binder.setLibraries(project([STONE, { ...ROUGH, colorMapId: TILES }]));
    const [after, ...others] = worn();
    expect(others).toEqual([]);
    expect(after).not.toBe(before);
    expect(freed).toBe(0);
    // The bricks until the frame in flight is over, and the tiles.
    expect(assets.stats.held).toBe(2);
    binder.beginFrame();
    expect(freed).toBe(1);
    expect(assets.stats.held).toBe(1);

    // An image loaded again is another one.
    binder.remountNaming(new Set([TILES]));
    expect(worn().size).toBe(1);
    expect(worn()).not.toContain(after);
    // One it does not draw is none of its business.
    const [current] = worn();
    binder.remountNaming(new Set([BRICKS]));
    expect(worn()).toEqual(new Set([current]));
  });
});

/*
 * Three meshes named the same material asset, and one texture change gave each
 * of them its own copy, each replacement freeing the one the previous mesh had
 * just adopted.
 */
describe('a material asset shared by several meshes', () => {
  it('stays one material when a texture slot changes', () => {
    const meshes = [box('#ff0000'), box('#00ff00'), box('#0000ff')];
    const binder = binderOn();

    binder.setLibraries(project([STONE, createMaterial()]));
    binder.sync(sceneWith(meshes));
    expect(materialsOf(binder.context).size).toBe(1);

    // Assigning a texture is what no patch can absorb: a node material with a
    // new texture slot is a new shader pipeline, so it is built again — once,
    // not once per mesh.
    binder.setLibraries(project([STONE, { ...createMaterial(), colorMapId: BRICKS }]));

    const rendered = meshes.map(({ entity }) => wornBy(binder, entity.id));
    expect(materialsOf(binder.context).size).toBe(1);
    // The one that matters: N-1 of these used to hold a material already in the
    // retire queue.
    expect(new Set(rendered).size).toBe(1);
  });
});

describe('a hold on a material of the project', () => {
  it('is given back by each that stops wearing it, and with the last the material is freed', () => {
    const [first, second] = [box('#ff0000'), box('#00ff00')];
    const binder = binderOn();
    const shared = materialsOf(binder.context);
    binder.setLibraries(project([STONE, ROUGH], [BRASS, createMaterial('#b58a3c')]));
    binder.sync(sceneWith([first, second]));
    expect(shared.size).toBe(1);
    let freed = 0;
    wornBy(binder, first.entity.id).addEventListener('dispose', () => (freed += 1));

    // One wears another, then its own values; the second goes.
    const linked = (materialId: AssetId | null): EntityTemplate => ({
      ...first,
      components: first.components.map((component) => (component.type === 'mesh' ? { ...component, materialId } : component)),
    });
    binder.sync(sceneWith([linked(BRASS), second]));
    expect([shared.size, colourOf(binder, first)]).toEqual([2, '#b58a3c']);
    binder.sync(sceneWith([linked(null), second]));
    expect([shared.size, colourOf(binder, first)]).toEqual([1, '#ff0000']);
    binder.sync(sceneWith([linked(null)]));
    expect(shared.size).toBe(0);

    expect(freed).toBe(0);
    binder.beginFrame();
    expect(freed).toBe(1);
  });
});
