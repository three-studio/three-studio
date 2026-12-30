import {
  assertDefined,
  createEntity,
  fixedId,
  prefabKind,
  type AssetId,
  type EntityId,
  type EntityTemplate,
} from '@three-studio/core';
import {
  createLight,
  createMaterial,
  createMeshComponent,
  createMeshEntity,
  materialKind,
  render3dBatching,
  type MaterialDef,
} from '@three-studio/render3d/core';
import {
  AssetCache,
  NULL_ASSET_RESOLVER,
  SceneBinder,
  StudioTime,
  World,
  type EditWorldOptions,
} from '@three-studio/runtime';
import { BatchedMesh, Layers, Matrix4, Mesh, PerspectiveCamera, Vector3, type Camera } from 'three/webgpu';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { held, nest, prefabWith, sceneWith, settingsWith } from '../../../packages/core/test/fixtures';
import { resolveEntityId } from '../../../packages/runtime/src/systems/identity';
import { binderOptions } from '../../../packages/runtime/test/binders';
import { gameRegistries } from './registries';

/*
 * Meshes that draw the same thing are drawn in one go: a batch hides each and
 * draws an instance of it, wherever it hangs. What it takes to keep that true
 * as they come, move and go is what these hold it by.
 */

const registries = gameRegistries();

afterEach(() => {
  vi.restoreAllMocks();
});

const STEP = 1 / 60;

/** A binder for a project that batches, which is what the setting defaults to, or for one that does not. */
function batching(on = true): SceneBinder {
  const binder = new SceneBinder(binderOptions(registries, { settings: settingsWith([render3dBatching, on]) }));
  onTestFinished(() => binder.dispose());
  return binder;
}

/** The project's shared materials, as its libraries hold them. */
const materials = (entries: readonly (readonly [AssetId, MaterialDef])[]) => new Map([held(materialKind, new Map(entries))]);

/** The `Mesh` a mesh component produced, under the entity's container. */
function meshOf(binder: SceneBinder, entityId: EntityId): Mesh {
  const found = binder.getObject(entityId)?.children.find((child) => child instanceof Mesh);
  if (!(found instanceof Mesh)) throw new Error(`no mesh bound for ${entityId}`);
  return found;
}

/** An entity whose mesh casts and takes a shadow, or neither. */
const shadowing = ({ entity, components }: EntityTemplate, shadows: boolean): EntityTemplate => ({
  entity,
  components: components.map((component) =>
    component.type === 'mesh' ? { ...component, castShadow: shadows, receiveShadow: shadows } : component,
  ),
});

/** Identical cubes on a row: `MIN_BATCH_SIZE` of them form exactly one batch. */
function cubes(count: number, shadows = false): EntityTemplate[] {
  return Array.from({ length: count }, (_, i) => {
    const cube = shadowing(createMeshEntity('box'), shadows);
    cube.entity.transform.position = [i % 2, 0.5, Math.floor(i / 2)];
    return cube;
  });
}

/** The same cubes, with one of them no longer casting or taking a shadow. */
const withoutShadows = (field: readonly EntityTemplate[], index: number): EntityTemplate[] =>
  field.map((cube, at) => (at === index ? shadowing(cube, false) : cube));

/** One of these cubes, which is there. */
const at = (field: readonly EntityTemplate[], index: number): EntityTemplate => assertDefined(field[index], `the cube ${index}`);

/** A lamp whose light casts a shadow, or no longer does. */
const lampCasting = (castShadow: boolean, lamp = createEntity('Lamp', [createLight('point')])): EntityTemplate => ({
  ...lamp,
  components: lamp.components.map((component) => (component.type === 'light' ? { ...component, castShadow } : component)),
});

/** What a world does before each draw: its matrices walked, then its drawings told of them. */
function prepareDraw(binder: SceneBinder): void {
  binder.root.updateMatrixWorld();
  binder.prepareDraw();
}

/** The batches the binder put in the graph, formed for the draw, as everything a batch shows is. */
function batchesOf(binder: SceneBinder): BatchedMesh[] {
  prepareDraw(binder);
  const found: BatchedMesh[] = [];
  binder.root.traverse((object) => {
    if (object instanceof BatchedMesh) found.push(object);
  });
  return found;
}

/** The one batch a scene produced, which is what every case here builds. */
function batchOf(binder: SceneBinder): BatchedMesh {
  const [batch, ...others] = batchesOf(binder);
  if (others.length > 0) throw new Error(`expected one batch, found ${others.length + 1}`);
  return assertDefined(batch, 'the batch');
}

/** The batch a group of cubes formed, told apart by the flag in their key. */
const batchFor = (binder: SceneBinder, shadows: boolean): BatchedMesh =>
  assertDefined(batchesOf(binder).find((batch) => batch.castShadow === shadows), `a batch with castShadow=${shadows}`);

/** Where a batch actually draws one of its instances. */
function drawnAt(batch: BatchedMesh, slot: number): number[] {
  const matrix = new Matrix4();
  batch.getMatrixAt(slot, matrix);
  return new Vector3().setFromMatrixPosition(matrix).toArray();
}

/**
 * How many instances a batch would draw for this camera.
 *
 * `onBeforeRender` is where a `BatchedMesh` decides its multi-draw list, and it
 * needs nothing from the renderer or the scene — a camera, the geometry and the
 * material are the whole of what it reads. Which is what makes the decision
 * testable under Node, and the count it lands on is only readable on the object
 * itself, under a name three keeps to itself.
 */
function instancesDrawnFor(batch: BatchedMesh, camera: Camera): number {
  Reflect.apply(batch.onBeforeRender, batch, [null, null, camera, batch.geometry, batch.material]);
  const count: unknown = Reflect.get(batch, '_multiDrawCount');
  if (typeof count !== 'number') throw new Error('three counts what a batch draws under another name');
  return count;
}

/** The entity a ray that hit a batch's instance landed on. */
const ownerAt = (binder: SceneBinder, batch: BatchedMesh, slot: number): EntityId | undefined =>
  resolveEntityId(binder.objectAt({ object: batch, batchId: slot, distance: 1, point: new Vector3() }));

/**
 * The slot a batch holds an entity in, asked the only way a click can ask it.
 *
 * There is no index from entity to slot — `objectAt` is the one direction that
 * exists, because it is the one a raycast needs.
 */
const slotFor = (binder: SceneBinder, batch: BatchedMesh, entityId: EntityId): number | undefined =>
  [...Array(batch.maxInstanceCount).keys()].find((slot) => ownerAt(binder, batch, slot) === entityId);

/** A camera pointing away from everything these tests build. */
function cameraLookingAway(): Camera {
  const camera = new PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.set(0, 0, -1000);
  camera.updateMatrixWorld(true);
  camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
  return camera;
}

/*
 * A `BatchedMesh` keeps one multi-draw list for the whole frame and rebuilds it
 * in `onBeforeRender` — once per camera. The six faces of a point light's shadow
 * map each overwrite it, and the last one decides what the colour pass draws.
 * With a light above four cubes the list came out empty and every cube vanished.
 */
describe('batching a scene that casts shadows', () => {
  const fourCubes = () => cubes(4, true);

  it('culls per instance while nothing casts a shadow', () => {
    const binder = batching();
    binder.sync(sceneWith(fourCubes()));

    // The case the batch was built for: a large static field, one draw, and
    // instances outside the view skipped.
    expect(batchesOf(binder)).toHaveLength(1);
    expect(batchesOf(binder)[0]?.perObjectFrustumCulled).toBe(true);
  });

  it('gives up per-instance culling once a light casts a shadow', () => {
    const field = fourCubes();
    const light = lampCasting(true);

    const binder = batching();
    binder.sync(sceneWith([...field, light]));

    expect(batchesOf(binder)[0]?.perObjectFrustumCulled).toBe(false);
  });

  it('changes its mind when the light stops casting', () => {
    const field = fourCubes();
    const light = lampCasting(true);

    const binder = batching();
    binder.sync(sceneWith([...field, light]));
    expect(batchesOf(binder)[0]?.perObjectFrustumCulled).toBe(false);

    binder.sync(sceneWith([...field, lampCasting(false, light)]));

    // Decided every sync: adding or editing a light changes the answer without
    // changing any batch's membership.
    expect(batchesOf(binder)[0]?.perObjectFrustumCulled).toBe(true);
  });

  it('forgets a shadow caster that was deleted', () => {
    const field = fourCubes();
    const light = lampCasting(true);

    const binder = batching();
    binder.sync(sceneWith([...field, light]));
    binder.sync(sceneWith(field));

    expect(batchesOf(binder)[0]?.perObjectFrustumCulled).toBe(true);
  });
});

/*
 * A batch is kept or thrown away on one question — "are these the same meshes?"
 * — and that question is blind to everything that changes around them. What
 * they point at, where they have moved to, and what three cached about them the
 * first time it drew them. Every case below is one of those blind spots.
 */
describe('what a batch has to notice', () => {
  it('follows a shared material that was replaced under it', () => {
    const ROCK = fixedId('asset', 'rock');
    const linked = [0, 1, 2, 3].map(() => createEntity('Cube', [{ ...createMeshComponent('box'), materialId: ROCK }]));
    const binder = batching();
    const flat = createMaterial('#ffffff');

    binder.setLibraries(materials([[ROCK, flat]]));
    binder.sync(sceneWith(linked));
    expect(batchOf(binder).material).toBe(meshOf(binder, at(linked, 0).entity.id).material);

    // A texture slot, not a uniform: a node material with a different slot is a
    // different shader, so the pool swaps the object rather than patching it.
    // The asset id does not change, so neither does `batchKey` — and the meshes
    // survive every patch, so the group looks identical. Nothing in the regroup
    // could see this but the material itself.
    const textured: MaterialDef = { ...flat, colorMapId: fixedId('asset', 'gravel') };
    binder.setLibraries(materials([[ROCK, textured]]));

    // The old material is in the retire queue by now, and `beginFrame` will free
    // it. A batch still pointing at it draws with a destroyed pipeline.
    expect(batchOf(binder).material).toBe(meshOf(binder, at(linked, 0).entity.id).material);
  });

  it('keeps its instances when the member it took its material from leaves, and draws a member’s', () => {
    const [first, ...rest] = cubes(6);
    if (first === undefined) throw new Error('no cubes');
    const binder = batching();
    binder.sync(sceneWith([first, ...rest]));
    const batch = batchOf(binder);
    // Embedded, so the material is the first member's own.
    expect(batch.material).toBe(meshOf(binder, first.entity.id).material);

    binder.sync(sceneWith(rest));

    // The same object, its geometry and its matrices kept: a game that spawns
    // and destroys destroys the oldest first, which is the member a batch takes
    // its material from, and rebuilding for that rebuilt the batch every frame.
    expect(batchOf(binder)).toBe(batch);
    expect(batch.instanceCount).toBe(5);
    expect(rest.map((cube) => meshOf(binder, cube.entity.id).material)).toContain(batch.material);
  });

  it('does not cull itself against bounds three computed once and cached', () => {
    const binder = batching();
    binder.sync(sceneWith(cubes(4)));

    /*
     * `setMatrixAt` writes the matrix texture and nothing else — not
     * `boundingSphere`, not `boundingBox`. `Frustum.intersectsObject` computes
     * the sphere the first time it needs one and keeps it for good, so a batch
     * whose instances then move is culled against where they used to be. Under
     * physics that means the whole field vanishing at once.
     *
     * The culling worth having is per instance, which recomputes bounds every
     * frame; the object-level test only ever repeated it, badly.
     */
    expect(batchOf(binder).frustumCulled).toBe(false);
  });

  it('moves the batched children of an entity that moved', () => {
    const children = cubes(4);
    const parent = nest(createEntity('Crates'), ...children);

    const binder = batching();
    binder.sync(sceneWith([parent, ...children]));
    prepareDraw(binder);
    expect(drawnAt(batchOf(binder), 0)).toEqual([0, 0.5, 0]);

    // A transform patch names the entity it touched and nothing below it —
    // `affectedEntities` reads the id out of the patch path. The children's
    // world matrices do follow, but only the named entity's own slots were
    // once written, so the batch kept drawing them where they were.
    const moved = structuredClone(parent);
    moved.entity.transform.position = [10, 0, 0];
    binder.sync(sceneWith([moved, ...children]), new Set([parent.entity.id]));
    prepareDraw(binder);

    expect(drawnAt(batchOf(binder), 0)).toEqual([10, 0.5, 0]);
  });

  it('leaves the multi-draw list alone once it is built', () => {
    const binder = batching();
    binder.sync(sceneWith(cubes(4)));

    /*
     * `onBeforeRender` returns early only when visibility, per-instance culling
     * and sorting are all off (`BatchedMesh.js:1522`). Sorting is on by default,
     * so it rebuilt the list for every camera — including the six faces of a
     * point light's shadow map, which is the whole of it. Front-to-back order
     * buys nothing for the opaque geometry this batches.
     */
    expect(batchOf(binder).sortObjects).toBe(false);
  });

  it('draws everything again when a shadow takes per-instance culling away', () => {
    const field = cubes(4);
    const binder = batching();
    binder.sync(sceneWith(field));

    const batch = batchOf(binder);
    const away = cameraLookingAway();
    expect(instancesDrawnFor(batch, away)).toBe(0);

    // Culling off, so all four must come back — and the flag alone cannot say
    // so: with sorting off as well, `onBeforeRender` returns before it looks at
    // it, and the empty list from the culled pass would stand for good.
    binder.sync(sceneWith([...field, lampCasting(true)]));

    expect(batch.perObjectFrustumCulled).toBe(false);
    expect(instancesDrawnFor(batch, away)).toBe(4);
  });

  it('hands a member to another batch without drawing it twice', () => {
    /*
     * Two batches that already exist, and a mesh that moves from one to the
     * other — `castShadow` is in `batchKey`, so flipping it is enough.
     *
     * The regroup walks the batches in creation order, so the batch that
     * *gains* the mesh is visited first here, and the one that loses it second.
     * Giving the mesh its visibility back at that point undoes what the new
     * batch just did: it would be drawn by itself *and* as an instance, and
     * with `slotOf` cleared its instance would never move again.
     *
     * The old code could not reach this — any membership change disposed both
     * batches and rebuilt them from scratch. Making membership incremental took
     * that accidental safety away.
     */
    const plain = cubes(4, false);
    const shadowed = cubes(5, true);
    const binder = batching();
    // Plain first, so its batch is created first and refit first.
    binder.sync(sceneWith([...plain, ...shadowed]));

    expect(batchFor(binder, false).instanceCount).toBe(4);
    expect(batchFor(binder, true).instanceCount).toBe(5);

    const migrant = at(shadowed, 1);
    binder.sync(sceneWith([...plain, ...withoutShadows(shadowed, 1)]));

    expect(batchFor(binder, false).instanceCount).toBe(5);
    expect(batchFor(binder, true).instanceCount).toBe(4);
    // Its batch draws it now, so it must not draw itself as well.
    expect(meshOf(binder, migrant.entity.id).visible).toBe(false);
    // And the batch that took it must still answer for it, or the click that
    // lands on it selects nothing and its matrix is never written again.
    expect(slotFor(binder, batchFor(binder, false), migrant.entity.id)).toBeDefined();
  });

  it('hands its members over even when the batch they leave is torn down', () => {
    // The same hazard through the other door: every member of the departing
    // batch leaves it, so nothing is left to refit and it is disposed instead —
    // and disposal hands its members back exactly as the refit does, after the
    // batch that took them, visited first, has hidden them.
    const plain = cubes(4, false);
    const shadowed = cubes(4, true);
    const binder = batching();
    binder.sync(sceneWith([...plain, ...shadowed]));

    const unshadowed = shadowed.reduce((field, _, index) => withoutShadows(field, index), shadowed);
    binder.sync(sceneWith([...plain, ...unshadowed]));

    expect(batchFor(binder, false).instanceCount).toBe(8);
    expect(batchesOf(binder)).toHaveLength(1);
    for (const migrant of shadowed) {
      expect(meshOf(binder, migrant.entity.id).visible).toBe(false);
      expect(slotFor(binder, batchFor(binder, false), migrant.entity.id)).toBeDefined();
    }
  });

  it('keeps resolving a click after a member left and another took its slot', () => {
    const field = cubes(6);
    const binder = batching();
    binder.sync(sceneWith(field));

    const batch = batchOf(binder);
    const gone = at(field, 2).entity.id;
    const arrival = at(cubes(1), 0);

    // `addInstance` reuses freed ids first, so the newcomer lands in the slot
    // the departure left. A stale `bySlot` entry there would hand every click on
    // it the id of an entity the document no longer holds.
    binder.sync(sceneWith([...field.filter((cube) => cube.entity.id !== gone), arrival]));
    expect(batchOf(binder)).toBe(batch);

    for (const cube of [...field.filter((c) => c.entity.id !== gone), arrival]) {
      const slot = [...Array(batch.maxInstanceCount).keys()].find(
        (candidate) => ownerAt(binder, batch, candidate) === cube.entity.id,
      );
      expect(slot).toBeDefined();
    }
    // And nothing still answers for the entity that left.
    const orphaned = [...Array(batch.maxInstanceCount).keys()].some(
      (slot) => ownerAt(binder, batch, slot) === gone,
    );
    expect(orphaned).toBe(false);
  });

  it('adds and removes instances instead of rebuilding the whole batch', () => {
    const field = cubes(6);
    const binder = batching();
    binder.sync(sceneWith(field));

    const before = batchOf(binder);
    expect(before.instanceCount).toBe(6);
    // Room to grow, or placing one more object rebuilds the batch.
    expect(before.maxInstanceCount).toBeGreaterThan(6);

    const grown = [...field, ...cubes(1)];
    binder.sync(sceneWith(grown));
    expect(batchOf(binder)).toBe(before);
    expect(before.instanceCount).toBe(7);

    binder.sync(sceneWith(grown.slice(0, 5)));
    expect(batchOf(binder)).toBe(before);
    expect(before.instanceCount).toBe(5);
  });

  it('leaves the matrices of the crates already there alone when one is placed', () => {
    const field = cubes(6);
    const binder = batching();
    binder.sync(sceneWith(field));
    prepareDraw(binder);

    const batch = batchOf(binder);
    const settled = field.map((cube) => slotFor(binder, batch, cube.entity.id));
    const written = vi.spyOn(batch, 'setMatrixAt');

    // The dirty set an editor placement produces: the new entity, and nothing
    // else. `affectedEntities` reads the id straight out of the patch path.
    const arrival = at(cubes(1), 0);
    binder.sync(sceneWith([...field, arrival]), new Set([arrival.entity.id]));
    prepareDraw(binder);

    /*
     * Only the new slot holds an identity matrix. The six that were already
     * there hold the matrices they held — `deleteInstance` never moves an id —
     * and rewriting them is not free: `setMatrixAt` raises `needsUpdate`, and
     * three re-uploads the whole matrix texture, 246KB for a field of three
     * thousand, to place one crate.
     */
    const touched = written.mock.calls.map(([slot]) => slot);
    for (const slot of settled) expect(touched).not.toContain(slot);
    expect(touched).toContain(slotFor(binder, batch, arrival.entity.id));
  });

  it('takes a batched member out of the raycast, and gives it back when it leaves', () => {
    const field = cubes(4, true);
    const binder = batching();
    binder.sync(sceneWith(field));
    prepareDraw(binder);

    /*
     * `visible` is not enough. Three's raycaster tests `layers` and nothing
     * else — `Raycaster.js` gates `object.raycast` on `layers.test` alone — so
     * the hidden members of a batch were each answering a hit test that
     * `Picker` sorted by distance and then threw away, on top of the batch's own
     * instances. Twice the work per click, all of it wasted.
     */
    const member = meshOf(binder, at(field, 1).entity.id);
    expect(member.layers.test(new Layers())).toBe(false);

    /*
     * Out through the door the product has: `castShadow` is in the batch key, so
     * flipping it moves this cube out of the group, and one cube on its own is
     * under `MIN_BATCH_SIZE`. It draws itself again, so it has to answer clicks
     * again. Index 1 rather than 0 because the batch draws the material object
     * of its first member — losing that one disposes the batch instead of
     * refitting it, which is the case above.
     */
    binder.sync(sceneWith(withoutShadows(field, 1)));
    expect(batchesOf(binder)).toHaveLength(1);
    expect(member.visible).toBe(true);
    expect(member.layers.test(new Layers())).toBe(true);
  });

  it('draws every mesh itself when the project has batching off', () => {
    // The other half of the setting, and the only way it is reachable now: read
    // at construction, so a binder is either a batching one for its whole life
    // or is not one.
    const field = cubes(4);
    const binder = batching(false);
    binder.sync(sceneWith(field));

    expect(batchesOf(binder)).toHaveLength(0);
    for (const cube of field) {
      const mesh = meshOf(binder, cube.entity.id);
      expect(mesh.visible).toBe(true);
      expect(mesh.layers.test(new Layers())).toBe(true);
    }
  });
});

/*
 * A batch draws its members itself, wherever each hangs: one moved under an
 * entity that is hidden went on being drawn, since only what the document showed
 * or hid had the groups read again.
 */
describe('a member moved under another entity', () => {
  it('is drawn no more while that one is hidden, and again once out', () => {
    const [stored, ...rest] = [createMeshEntity('box'), ...[0, 1, 2, 3].map(() => createMeshEntity('box'))];
    const attic = createEntity('Attic');
    const hidden = { ...attic, entity: { ...attic.entity, visible: false } };
    const binder = batching();
    const drawnBy = (...templates: readonly EntityTemplate[]): number => {
      binder.sync(sceneWith(templates));
      return batchOf(binder).instanceCount;
    };

    expect(drawnBy(hidden, stored, ...rest)).toBe(5);

    const holding = { ...hidden, entity: { ...hidden.entity, children: [stored.entity.id] } };
    const put = { ...stored, entity: { ...stored.entity, parent: attic.entity.id } };
    expect(drawnBy(holding, put, ...rest)).toBe(4);

    expect(drawnBy(hidden, stored, ...rest)).toBe(5);
  });
});

/** The options of a world of these entities, whose project batches. */
function optionsFor(templates: readonly EntityTemplate[]): EditWorldOptions {
  return {
    time: new StudioTime(),
    document: sceneWith(templates),
    registries,
    assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
    settings: settingsWith([render3dBatching, true]),
  };
}

async function playing(options: EditWorldOptions): Promise<World> {
  const world = await World.play(options);
  onTestFinished(() => world.dispose());
  return world;
}

/** Boxes a batch draws, a metre apart. */
const crates = (count: number): EntityTemplate[] =>
  Array.from({ length: count }, (_, index) => {
    const crate = createMeshEntity('box');
    crate.entity.transform.position = [index, 0, 0];
    return crate;
  });

/** The batches a world draws, as its last draw left them. */
function batchesIn({ binder }: World): BatchedMesh[] {
  const found: BatchedMesh[] = [];
  binder.root.traverseVisible((object) => {
    if (object instanceof BatchedMesh) found.push(object);
  });
  return found;
}

/** The one batch a world draws. */
function batchIn(world: World): BatchedMesh {
  const [batch, ...others] = batchesIn(world);
  expect(others).toEqual([]);
  return assertDefined(batch, 'the batch');
}

/** Where a world's one batch draws an entity. */
function drawnIn(world: World, entityId: EntityId): number[] {
  const batch = batchIn(world);
  return drawnAt(batch, assertDefined(slotFor(world.binder, batch, entityId), `the slot of ${entityId}`));
}

describe('a batch of a world', () => {
  it('is told of what was placed again alone, and of nothing while nothing moves', async () => {
    const field = crates(6);
    const world = await playing(optionsFor(field));
    const written = vi.spyOn(BatchedMesh.prototype, 'setMatrixAt');
    const draw = (): number => {
      written.mockClear();
      world.frame(STEP);
      world.prepareDraw();
      return written.mock.calls.length;
    };

    expect(draw()).toBe(6);
    // three sends the whole texture of a batch's matrices again for each.
    expect(draw()).toBe(0);

    const { entity } = assertDefined(field[2], 'a crate');
    world.binder.getObject(entity.id)?.position.setY(3);
    expect(draw()).toBe(1);
    expect(drawnIn(world, entity.id)).toEqual([2, 3, 0]);
    expect(draw()).toBe(0);

    // Asked where it stands, as physics and scripts ask every frame.
    world.binder.getObject(entity.id)?.getWorldPosition(new Vector3());
    expect(draw()).toBe(0);
  });

  it('is told of a newcomer alone, one in the slot of another gone included', async () => {
    const field = crates(5);
    const world = await playing(optionsFor(field));
    world.prepareDraw();
    const batch = batchIn(world);
    const written = vi.spyOn(batch, 'setMatrixAt');
    const newcomer = createMeshEntity('box');
    newcomer.entity.transform.position = [0, 7, 0];

    world.destroy(assertDefined(field[1], 'a crate').entity.id);
    world.spawn(newcomer);
    world.frame(STEP);
    world.prepareDraw();

    expect(batchIn(world)).toBe(batch);
    expect(written).toHaveBeenCalledTimes(1);
    expect(drawnIn(world, newcomer.entity.id)).toEqual([0, 7, 0]);
  });

  it('shows what was changed while the game is held, with no frame', async () => {
    const field = crates(5);
    const { entity } = assertDefined(field[0], 'a crate');
    const world = await playing(optionsFor(field));
    world.frame(STEP);
    world.prepareDraw();

    world.binder.getObject(entity.id)?.position.setZ(4);
    const newcomer = createMeshEntity('box');
    newcomer.entity.transform.position = [0, 0, 9];
    world.spawn(newcomer);
    world.reconcile();
    world.prepareDraw();

    expect(drawnIn(world, entity.id)).toEqual([0, 0, 4]);
    expect(drawnIn(world, newcomer.entity.id)).toEqual([0, 0, 9]);
  });

  it('follows, in the edit view, a parent its gizmo moves before the document hears of it', () => {
    const pallet = createEntity('Pallet');
    const load = crates(4);
    const world = World.edit(optionsFor([nest(pallet, ...load), ...load]));
    onTestFinished(() => world.dispose());
    world.prepareDraw();

    world.binder.getObject(pallet.entity.id)?.position.setX(10);
    world.prepareDraw();

    expect(load.map(({ entity }) => drawnIn(world, entity.id))).toEqual([
      [10, 0, 0],
      [11, 0, 0],
      [12, 0, 0],
      [13, 0, 0],
    ]);
  });

  it('is left to the draw, which groups what the frame spawned and placed in one go', async () => {
    // A regroup walks every batchable mesh the world draws: one at each call
    // made a thousand placements in a frame take a second rather than 60 ms.
    const crate = fixedId('asset', 'crate');
    const box = createMeshEntity('box');
    const world = await playing({
      ...optionsFor(Array.from({ length: 4 }, () => createMeshEntity('box'))),
      libraries: new Map([held(prefabKind, new Map([[crate, { ...prefabWith('Crate', [box], box.entity.id), id: crate }]]))]),
    });
    const batches = () => batchesIn(world).map((batch) => batch.name);
    world.prepareDraw();
    expect(batches()).toEqual(['Batch(4)']);

    world.spawn(createMeshEntity('box'));
    world.spawn(createMeshEntity('box'));
    world.instantiate(crate);
    world.frame(STEP);
    expect(batches()).toEqual(['Batch(4)']);

    world.prepareDraw();
    expect(batches()).toEqual(['Batch(7)']);
  });

  it('draws nothing of a scene while it builds, and is there whole for what compiles it ahead, then for its start', async () => {
    const boxes = Array.from({ length: 40 }, () => createMeshEntity('box'));
    const world = await playing(optionsFor([]));
    const scene = world.loadScene({ ...sceneWith(boxes), id: fixedId('scene', 'warehouse') }, { buildBudgetMs: 0 });
    /** Those a draw is made of. */
    const batches = () => {
      world.prepareDraw();
      return batchesIn(world);
    };

    let early = 0;
    for (let frame = 0; frame < boxes.length; frame += 1) {
      world.frame(STEP);
      early += batches().length;
    }
    await scene.ready;
    world.frame(STEP);
    early += batches().length;
    expect(early).toBe(0);

    const ahead = scene.root.children.filter((child) => child instanceof BatchedMesh);
    expect(ahead.map((batch) => batch.name)).toEqual(['Batch(40)']);
    world.startScene(scene);
    expect(batches()).toEqual(ahead);
  });

  it('is of one scene: it goes with it, and leaves another’s as it was', async () => {
    const world = await playing(optionsFor(crates(4)));
    const scene = world.loadScene({ ...sceneWith(crates(5)), id: fixedId('scene', 'warehouse') });
    await scene.ready;
    world.prepareDraw();
    const own = batchIn(world);
    expect(own.name).toBe('Batch(4)');

    world.startScene(scene);
    world.prepareDraw();
    expect(batchesIn(world).map((batch) => batch.name)).toEqual(['Batch(4)', 'Batch(5)']);

    world.unloadScene(scene);
    expect(batchesIn(world)).toEqual([own]);
    world.prepareDraw();
    expect(batchesIn(world)).toEqual([own]);
    expect(own.name).toBe('Batch(4)');
  });

  it('leaves out what is hidden in a scene that builds, as in one that is up', async () => {
    const field = crates(6);
    const { entity } = assertDefined(field[2], 'a crate');
    entity.visible = false;
    const world = await playing(optionsFor([]));
    const scene = world.loadScene({ ...sceneWith(field), id: fixedId('scene', 'warehouse') });
    await scene.ready;
    world.prepareDraw();
    const [batch, ...others] = scene.root.children.filter((child) => child instanceof BatchedMesh);
    expect(batch?.name).toBe('Batch(5)');
    expect(others).toEqual([]);
  });
});
