import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  CACHE_DIR,
  buildActiveProfile,
  buildProfiles,
  componentAssets,
  componentsOf,
  findComponent,
  decodeProjectSettings,
  decodeScene,
  documentsOf,
  fixedId,
  isAssetId,
  type ComponentDoc,
  type SceneDoc,
  unwrap,
  prefabKind,
} from '@three-studio/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readLibraries } from '../../../packages/project/src/assets/assetLibraries';
import { readAssetMeta } from '../../../packages/project/src/assets/assetScan';
import { readGlb } from '../../../packages/project/src/copies/glb';
import { scanAssets } from '../../../packages/project/test/scan';
import { openProject } from '@three-studio/project';
import {
  GEOMETRY,
  TEXTURES,
  geometryCounts,
  texturesCounts,
  type GeometryRecipe,
  type TexturesRecipe,
} from '../generate/glb';
import {
  ASSETS,
  DYNAMICS,
  LARGE,
  RENDER,
  SECOND_SCENE,
  assetTextures,
  repaintAssetTexture,
  writeAssetTexture,
  ballastPaths,
  bodyScene,
  dynamicsScene,
  largeScene,
  renderScene,
  writeAssetsProject,
  writeBigTexture,
  writeBodyProject,
  writeDynamicsProject,
  writeGeometryProject,
  writeLargeProject,
  writeRenderProject,
  writeScriptedProject,
  writeTexturesProject,
  type ScriptedRecipe,
} from '../generate/projects';
import { builtInRegistries, projectHost } from '../registries';

const registries = builtInRegistries();

/*
 * The harness's projects, held to what the scenarios assume of them.
 *
 * Each recipe is written at a reduced size and opened by the app's own code:
 * a format change or a renamed factory fails here, in `npm test`, rather than
 * twenty minutes into a run. The full-size recipes are counted without
 * encoding a byte, since writing them is gigabytes and tens of seconds.
 */

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const UNSIGNED_SHORT = 5123;

const entityCount = (scene: SceneDoc): number => scene.entities.size;

/** The asset references the scenes hold, against the ids the project's scan lists. */
async function references(projectPath: string, scenes: readonly SceneDoc[]): Promise<{ resolved: number; unresolved: string[] }> {
  const known = new Set((await scanAssets(registries, projectPath)).assets.map((asset) => asset.id));
  const named = scenes
    .flatMap((scene) => [...scene.entities.keys()].flatMap((entityId) => componentsOf(registries, scene, entityId)))
    .flatMap((component) => componentAssets(registries, component))
    .filter(isAssetId);
  return {
    resolved: named.filter((assetId) => known.has(assetId)).length,
    unresolved: named.filter((assetId) => !known.has(assetId)),
  };
}

/** The project's start scene, as the editor reads it. */
async function startScene(projectPath: string): Promise<SceneDoc> {
  const { sceneJson } = await (await openProject(projectHost(), projectPath)).load(null);
  return unwrap(decodeScene(registries, sceneJson), 'Scene file');
}

/**
 * What a body of the `dynamics` recipe is made of, as one line: its components'
 * types, its Rigid Body's type and its Collider's shape, in alphabetical order.
 */
function bodyOf(components: readonly ComponentDoc[]): string {
  return components
    .map((component) => {
      if (component.type === 'rigidbody') return `rigidbody ${component.bodyType}`;
      if (component.type === 'collider') return `collider ${component.shape.kind}`;
      return component.type;
    })
    .sort()
    .join(', ');
}

describe('the full-size recipes, counted without encoding a byte', () => {
  it('render has 3 004 entities', () => {
    expect(entityCount(renderScene(RENDER))).toBe(3004);
  });

  it('body is render and one more entity, the only one with a body', () => {
    const scene = bodyScene(RENDER);
    expect(entityCount(scene)).toBe(3005);
    const held = [...scene.entities.values()].map((entity) => bodyOf(componentsOf(registries, scene, entity.id)));
    expect(held.filter((types) => /rigidbody|collider/.test(types))).toEqual(['collider box, mesh, rigidbody dynamic']);
  });

  it('large has 10 003 entities', () => {
    expect(entityCount(largeScene(LARGE))).toBe(10_003);
  });

  it('assets has 3 000 textures of distinct colours, in 30 folders', () => {
    const textures = assetTextures(ASSETS);
    expect(textures).toHaveLength(3000);
    expect(new Set(textures.map((texture) => texture.color)).size).toBe(3000);
    expect(new Set(textures.map((texture) => dirname(texture.path))).size).toBe(30);
  });

  it('geometry has 1 500 meshes, about 15 million triangles, and at least 300 MB of buffers', () => {
    const counts = geometryCounts(GEOMETRY);
    expect(counts.meshes).toBe(1500);
    expect(counts.triangles).toBe(14_700_000);
    expect(counts.binBytes).toBeGreaterThanOrEqual(300 * 1024 * 1024);
  });

  it('textures has 24 images', () => {
    expect(texturesCounts(TEXTURES).images).toBe(24);
  });

  it('dynamics has 1 004 entities: 1 000 boxes, each a mesh, a dynamic Rigid Body, a box Collider and a script, and the Spawner given the Crate', () => {
    const crate = fixedId('asset', 'crate');
    const scene = dynamicsScene(DYNAMICS, { spin: fixedId('asset', 'spin'), spawner: fixedId('asset', 'spawner'), crate });
    expect(entityCount(scene)).toBe(1004);
    const boxes = [...scene.entities.values()].filter((entity) => entity.name.startsWith('Box '));
    expect(boxes).toHaveLength(1000);
    expect(new Set(boxes.map((box) => bodyOf(componentsOf(registries, scene, box.id))))).toEqual(
      new Set(['collider box, mesh, rigidbody dynamic, script']),
    );
    const spawner = [...scene.entities.values()].find((entity) => entity.name === 'Spawner');
    const script = spawner && findComponent(scene, spawner.id, 'script');
    expect([script?.assetId, script?.props]).toEqual([fixedId('asset', 'spawner'), { crate }]);
  });
});

describe('each recipe at a reduced size, opened by the app', () => {
  let parent = '';
  beforeAll(async () => {
    parent = await mkdtemp(join(tmpdir(), 'perf-generators-'));
  });
  afterAll(async () => {
    await rm(parent, { recursive: true, force: true });
  });

  it('render', async () => {
    const path = await writeRenderProject(parent, { props: 60, columns: 10 });
    const scene = await startScene(path);
    expect(entityCount(scene)).toBe(64);
    expect(await references(path, [scene])).toEqual({ resolved: 0, unresolved: [] });
  });

  it('body', async () => {
    const path = await writeBodyProject(parent, { props: 60, columns: 10 });
    expect(entityCount(await startScene(path))).toBe(65);
  });

  it('large', async () => {
    const path = await writeLargeProject(parent, { groups: 12, columns: 4, childrenPerGroup: 9 });
    const scene = await startScene(path);
    expect(entityCount(scene)).toBe(123);
    // The groups are what scenario 2 selects: ten entities each, children included.
    expect(scene.rootOrder.filter((id) => scene.entities.get(id)?.children.length === 9)).toHaveLength(12);
  });

  it('assets', async () => {
    const recipe = { textures: 30, folders: 3 };
    const path = await writeAssetsProject(parent, recipe);
    await startScene(path);
    const manifest = await scanAssets(registries, path);
    expect(manifest.assets.filter((asset) => asset.kind === 'texture')).toHaveLength(30);
    expect(manifest.folders).toEqual(expect.arrayContaining(['textures/pack-00', 'textures/pack-01', 'textures/pack-02']));
    // An export of it carries every asset, not the starter scene's none.
    const { project, scenes } = await (await openProject(projectHost(), path)).load(null);
    // Shown in a second window: a window of its own shows a scene of its own.
    expect(scenes.map((scene) => scene.name)).toContain(SECOND_SCENE);
    const settings = unwrap(decodeProjectSettings(registries, project.settings), 'settings');
    const active = settings.get(buildProfiles).find((profile) => profile.id === settings.get(buildActiveProfile));
    expect(active?.includeAllAssets).toBe(true);

    // Repainted, then put back as it was: the next launch finds the project as this one did.
    const [, texture] = assetTextures(recipe);
    if (texture === undefined) throw new Error('no second texture');
    const hash = async () => (await scanAssets(registries, path)).assets.find((asset) => asset.path === texture.path)?.hash;
    const file = join(path, texture.path);
    const [before, written, { mtimeMs }] = [await hash(), await readFile(file), await stat(file)];
    await repaintAssetTexture(path, texture);
    expect(await hash()).not.toBe(before);
    await writeAssetTexture(path, texture);
    expect(await hash()).toBe(before);
    expect(await readFile(file)).toEqual(written);
    expect((await stat(file)).mtimeMs).toBe(mtimeMs);
  });

  it('the texture to import: 8192² as its header says, and megabytes to decode rather than a flat colour', async () => {
    const file = await writeBigTexture(parent);
    const png = await readFile(file);
    expect(png.subarray(0, PNG_SIGNATURE.length)).toEqual(PNG_SIGNATURE);
    // IHDR comes first: after its length and its type, the width, then the height.
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([8192, 8192]);
    expect(png.length).toBeGreaterThan(2 * 1024 * 1024);
  });

  it(
    'geometry, loaded as written: 16-bit indices, no compression, and a marker where the copy would be',
    async () => {
      // Above the 2 MB under which the scan does not open a model at all, so
      // the rules that rewrite one before the editor sees it are the ones in
      // play: a change to them fails here first.
      const recipe: GeometryRecipe = { groups: 2, meshesPerGroup: 6, gridSide: 71, materials: 8 };
      const path = await writeGeometryProject(parent, recipe);
      const scene = await startScene(path);
      expect(entityCount(scene)).toBe(3);
      expect((await references(path, [scene])).resolved).toBe(1);

      const model = (await scanAssets(registries, path)).assets.find((asset) => asset.kind === 'model');
      if (!model) throw new Error('the model is not in the manifest');
      expect(model.sizeBytes).toBeGreaterThan(2 * 1024 * 1024);
      expect(model.importedPath).toBeNull();

      const meta = await readAssetMeta(registries, join(path, model.path));
      expect(meta?.settings).toMatchObject({ kind: 'model', compressGeometry: false });
      expect(await readdir(join(path, CACHE_DIR, 'imported', model.id))).toEqual([
        expect.stringMatching(/\.glb\.none$/),
      ]);

      const glb = readGlb(await readFile(join(path, model.path)));
      if (!glb) throw new Error('readGlb could not read the model back');
      expect(glb.json.meshes).toHaveLength(geometryCounts(recipe).meshes);
      expect(glb.bin.length).toBe(geometryCounts(recipe).binBytes);
      const indices = (glb.json.meshes ?? []).map((mesh) => mesh.primitives?.[0]?.indices);
      expect(indices.map((at) => (at === undefined ? undefined : glb.json.accessors?.[at]?.componentType))).toEqual(
        indices.map(() => UNSIGNED_SHORT),
      );
    },
    30_000,
  );

  it('textures', async () => {
    const recipe: TexturesRecipe = { primitives: 2, imageSide: 64 };
    const path = await writeTexturesProject(parent, recipe);
    const scene = await startScene(path);
    expect((await references(path, [scene])).resolved).toBe(1);

    const model = (await scanAssets(registries, path)).assets.find((asset) => asset.kind === 'model');
    if (!model) throw new Error('the model is not in the manifest');
    const glb = readGlb(await readFile(join(path, model.path)));
    if (!glb) throw new Error('readGlb could not read the model back');
    const images = glb.json.images ?? [];
    expect(images).toHaveLength(texturesCounts(recipe).images);
    for (const image of images) {
      const view = image.bufferView === undefined ? undefined : glb.json.bufferViews?.[image.bufferView];
      if (!view) throw new Error('an image without its view');
      const at = view.byteOffset ?? 0;
      expect(image.mimeType).toBe('image/png');
      expect(glb.bin.subarray(at, at + PNG_SIGNATURE.length)).toEqual(PNG_SIGNATURE);
    }
  });

  it('scripted: five scenes, A first, no loading scene and no persistent one, every script found', async () => {
    const recipe: ScriptedRecipe = {
      props: 10,
      ballast: 3,
      heavy: { props: 20, columns: 5 },
      heavyImages: { primitives: 1, imageSide: 64 },
    };
    const path = await writeScriptedProject(parent, recipe);
    const project = await openProject(projectHost(), path);
    const opened = await project.load(null);
    expect(opened.scenes.map((scene) => scene.name).sort()).toEqual(['A', 'B', 'Heavy', 'Loading', 'Persistent']);
    expect(opened.scenes.find((scene) => scene.id === opened.sceneId)?.name).toBe('A');
    expect(opened.project.settings['scenes.loading']).toBeUndefined();
    expect(opened.project.settings['scenes.persistent']).toBeUndefined();

    const scenes = new Map<string, SceneDoc>();
    for (const entry of opened.scenes) {
      scenes.set(entry.name, unwrap(decodeScene(registries, await project.readScene(entry.path)), 'Scene file'));
    }
    const counts = Object.fromEntries([...scenes].map(([name, scene]) => [name, entityCount(scene)]));
    // A: the props, a sun, a camera, the Director and one entity per ballast
    // script; B the same without the ballast; Loading a cube, a sun and a camera;
    // Heavy the field and its model; Persistent its Keeper.
    expect(counts).toEqual({ A: 16, B: 13, Loading: 3, Heavy: 25, Persistent: 1 });

    const manifest = await scanAssets(registries, path);
    expect(manifest.assets.filter((asset) => asset.kind === 'script')).toHaveLength(3 + recipe.ballast);
    expect(ballastPaths(recipe).every((ballast) => manifest.assets.some((asset) => asset.path === ballast))).toBe(true);
    // A Director in A and in B, the ballast in A, the Spinner in Loading, the
    // model in Heavy, the Keeper in Persistent.
    expect(await references(path, [...scenes.values()])).toEqual({ resolved: 5 + recipe.ballast, unresolved: [] });
  });

  it('dynamics: one scene, Dynamics, its boxes resting on a solid floor, and the Crate prefab', async () => {
    const written = await writeDynamicsProject(parent, { boxes: 20, columns: 5 });
    const opened = await (await openProject(projectHost(), written.path)).load(null);
    expect(opened.scenes.map((scene) => scene.name)).toEqual(['Dynamics']);

    const scene = await startScene(written.path);
    // The boxes, a floor, a sun, a camera and the Spawner; each box's Spin
    // found, and the Spawner's script.
    expect(entityCount(scene)).toBe(24);
    expect(await references(written.path, [scene])).toEqual({ resolved: 21, unresolved: [] });
    const floor = [...scene.entities.values()].find((entity) => entity.name === 'Ground');
    if (!floor) throw new Error('the scene has no floor');
    expect(bodyOf(componentsOf(registries, scene, floor.id))).toBe('collider box, mesh');
    // On the floor, whose top is at 0: at rest from the first step.
    const heights = [...scene.entities.values()]
      .filter((entity) => entity.name.startsWith('Box '))
      .map((box) => box.transform.position[1]);
    expect(new Set(heights)).toEqual(new Set([0.5]));

    const libraries = await readLibraries(registries, written.path, (await scanAssets(registries, written.path)).assets);
    expect(libraries.get(prefabKind.id)?.refused.size).toBe(0);
    const crate = documentsOf(libraries, prefabKind).get(written.crate);
    if (!crate) throw new Error('the Crate prefab is not the one the project lists');
    expect(crate.name).toBe('Crate');
    expect(crate.entities.size).toBe(1);
    expect(bodyOf(componentsOf(registries, crate, crate.root))).toBe('collider box, mesh, rigidbody dynamic');
  });
});
