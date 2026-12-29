import { assertDefined, createEntity, fixedId, type SceneDoc, type Setting } from '@three-studio/core';
import {
  createLight,
  createMaterial,
  createMeshComponent,
  createMeshEntity,
  materialKind,
  modelType,
  renderingBatching,
  renderingShadowMapSize,
} from '@three-studio/render3d/core';
import { AssetCache } from '@three-studio/runtime/assets/AssetCache';
import { NULL_ASSET_RESOLVER, type AssetResolver } from '@three-studio/runtime/assets/AssetResolver';
import { Mesh, type Object3D } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { held, sceneWith, settingsWith } from '../../../packages/core/test/fixtures';
import { EDITOR_OVERLAYS } from '../../../packages/editor/src/viewport/editorProjection';
import { digestOf, edited, played, type Shared } from '../../../packages/editor/test/editRig';
import { filesOf, stubImages } from '../../../packages/runtime/test/assetFixtures';
import { materialsOf } from '../src/runtime/materials';
import { serveModels } from './modelFiles';
import { windowRegistries } from './windowRegistries';

/*
 * What draws a scene, in the edit view and in Play: the same lights with the
 * same shadow maps, the same batches, the same materials worn. How the two are
 * compared, and what no comparison here can cover, is the editor's own
 * `parity.test.ts`.
 */

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Asset id of the shared material the fifth cube is linked to. */
const BRASS = fixedId('asset', 'material-brass');

/** One window's registries, as both modes are handed them. */
const registries = windowRegistries();

/**
 * A scene holding one of everything the two modes could disagree about.
 *
 * The counts are not arbitrary. **Four** identical cubes, because
 * `MIN_BATCH_SIZE` is 4 and three of them would form no batch at all — the
 * batching half of this test would then be comparing two scenes that both
 * declined to batch. A fifth cube linked to a shared material sits outside that
 * batch, which is what proves the batch is a group rather than "every mesh".
 * And the spot casts a shadow, so the batch has to give up per-instance culling:
 * a flag with a reason behind it rather than a default.
 */
function fixture(): SceneDoc {
  const spot = createEntity('Spot', [{ ...createLight('spot'), castShadow: true }]);
  const cubes = [0, 1, 2, 3].map(() => createMeshEntity('box'));
  const linked = createEntity('Linked', [{ ...createMeshComponent('box'), materialId: BRASS }]);
  return sceneWith([spot, ...cubes, linked]);
}

/**
 * What a window hands both: the project settings a build would carry, 4096
 * being the shadow map size the modes once disagreed on, and the files the
 * viewport hands to Play as it draws from them itself.
 */
function shared(resolver: AssetResolver = NULL_ASSET_RESOLVER, ...overrides: readonly (readonly [Setting<unknown>, unknown])[]): Shared {
  return {
    registries,
    assets: new AssetCache(registries, { resolver, idleBudgetBytes: 0 }),
    settings: settingsWith([renderingShadowMapSize, '4096'], ...overrides),
    libraries: new Map([held(materialKind, new Map([[BRASS, createMaterial('#b58a3c')]]))]),
  };
}

/** The first mesh under an entity's container. */
function meshUnder(object: Object3D | undefined): Mesh {
  const meshes: Mesh[] = [];
  object?.traverse((child) => {
    if (child instanceof Mesh) meshes.push(child);
  });
  return assertDefined(meshes[0], 'a mesh');
}

describe('the edit view and Play project a scene the same way', () => {
  it('differ by the editor overlays and by nothing else', async () => {
    // One cache for both, as the viewport hands its own to Play.
    const [scene, window] = [fixture(), shared()];

    const projection = await edited(scene, window);
    const world = await played(scene, window);
    const [view, running] = [digestOf(projection.world), digestOf(world)];

    // The one drawing of the edit view alone, then the overlays, are the whole
    // of the editor's addition, and they are stated rather than discovered —
    // that is what `only: 'edit'` and `EDITOR_OVERLAYS` are for.
    expect(registries.drawings.values().filter(({ only }) => only === 'edit').map(({ id }) => id)).toEqual(['render3d.defaultLights']);
    expect(view.overlays).toEqual(['DefaultLights', ...EDITOR_OVERLAYS]);
    expect(running.overlays).toEqual([]);

    expect({ ...view, overlays: [] }).toEqual(running);
    expect(running.lights).toMatchObject([{ type: 'SpotLight', castShadow: true, shadowMapSize: [4096, 4096] }]);
    expect([projection, world].map(({ binder }) => materialsOf(binder.context).size)).toEqual([1, 1]);
  });

  it('keeps the edit view’s default lights out of the projection', async () => {
    // A scene with no light of its own — the case the pair exists for, so
    // that an author's first cube is not a black square. Both halves matter: the
    // pair is beside the projection, and the projection holds no light. A build
    // has no such pair, so a light that leaked into `binder.root` here would be
    // a scene that looked lit in the editor and unlit once exported.
    const view = digestOf((await edited(sceneWith([createMeshEntity('box')]), shared())).world);

    expect(view.lights).toEqual([]);
    expect(view.overlays).toContain('DefaultLights');
  });

  it('fails that comparison the moment the two disagree about batching', async () => {
    const scene = fixture();

    // The disagreement one setting now makes impossible to express: the
    // viewport batching while the game does not. It used to be two defaults
    // written separately in two files, one of them commented as the opposite of
    // what it did — they agreed by accident, and nothing would have said so
    // when they stopped.
    const view = digestOf((await edited(scene, shared(undefined, [renderingBatching, true]))).world);
    const running = digestOf(await played(scene, shared(undefined, [renderingBatching, false])));

    expect({ ...view, overlays: [] }).not.toEqual(running);

    // And this is what the author would have been looking at. One `BatchedMesh`
    // holding the four identical cubes, which are hidden because the batch
    // draws them — leaving it and the fifth cube visible. Per-instance culling
    // is off because the spot casts a shadow; see `MeshBatcher.createBatch`.
    expect(view.draws.filter((draw) => draw.batch !== null)).toEqual([
      {
        // No entity: a batch belongs to the group, not to any one member.
        entityId: '',
        // Three's own answer for a `BatchedMesh`; see `DrawDigest.type`.
        type: 'Mesh',
        geometry: expect.any(String),
        material: expect.any(String),
        castShadow: true,
        receiveShadow: true,
        visible: true,
        batch: {
          members: 4,
          perObjectFrustumCulled: false,
          sortObjects: false,
          frustumCulled: false,
        },
      },
    ]);
    expect(view.draws.filter((draw) => draw.visible)).toHaveLength(2);

    // Against five meshes, each drawing itself.
    expect(running.draws.filter((draw) => draw.batch !== null)).toEqual([]);
    expect(running.draws.filter((draw) => draw.visible)).toHaveLength(5);
  });
});

describe('the edit view and Play draw from the window’s one cache', () => {
  it('hold one model twice, drawing its geometry once and materials of their own', async () => {
    stubImages();
    const server = await serveModels();
    const CHAIR = fixedId('asset', 'chair');
    const window = shared(filesOf(registries, () => server.url('chair.gltf')));
    const { assets } = window;
    const chair = createEntity('Chair', [{ ...modelType.create(), assetId: CHAIR }]);
    const scene = sceneWith([chair]);

    const projection = await edited(scene, window);
    const world = await played(scene, window);

    // Play parses nothing the edit view already holds …
    expect(server.requests('chair.gltf')).toBe(1);
    expect(assets.stats).toEqual({ entries: 1, held: 2, idleBytes: 0 });
    const inEdit = meshUnder(projection.binder.getObject(chair.entity.id));
    const inGame = meshUnder(world.binder.getObject(chair.entity.id));
    expect(inGame.geometry).toBe(inEdit.geometry);
    // … and a script tinting the game's materials tints none of the edit view's.
    expect(inGame.material).not.toBe(inEdit.material);

    world.dispose();
    expect(assets.stats.held).toBe(1);
    projection.world.dispose();
    expect(assets.stats.held).toBe(0);
  });
});
