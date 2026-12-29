import {
  assertDefined,
  createLightEntity,
  createSceneId,
  createWaterEntity,
  fixedId,
  noOverrides,
  skySunDirection,
  waterType,
  type EntityId,
  type EntityTemplate,
  type SceneDoc,
} from '@three-studio/core';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { sceneWith } from '../../../../core/test/fixtures';
import { AssetCache } from '../../../src/assets/AssetCache';
import { NULL_ASSET_RESOLVER } from '../../../src/assets/AssetResolver';
import { WaterSystem, type WaterHandle } from '../../../src/components/water/WaterSystem';
import { SceneBinder } from '../../../src/SceneBinder';
import { ENTITY_ID_KEY } from '../../../src/systems/identity';
import { WaterSurface } from '../../../src/systems/WaterSurface';
import { StudioTime } from '../../../src/time/StudioTime';
import type { LoadedScene } from '../../../src/world/scenes';
import { sunOf, type Sun } from '../../../src/world/sun';
import { World } from '../../../src/world/World';
import { filesOf, stubImages } from '../../assetFixtures';
import { binderOptions, systemContext } from '../../binders';
import { builtInRegistries } from '../../registries';
import { standInForTheBrowser, takeTheBrowserBack } from '../../worldRig';

/*
 * What a water component draws: one surface, which every edit writes in place,
 * and the sun it is lit by — its own, a light's, or the sky's of its scene.
 */

const registries = builtInRegistries();

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);
afterEach(() => {
  vi.restoreAllMocks();
});

const ENTITY_A = fixedId('entity', 'a');
const ENTITY_B = fixedId('entity', 'b');
const LAKE = fixedId('entity', 'lake');
const POND = fixedId('entity', 'pond');

/** Nothing provides a sun: a water falls back to the direction and colour it holds itself. */
function context() {
  const ctx = systemContext(registries);
  return { ctx, arena: ctx.arena };
}

/** The handle a patch hands back, which is never another surface's. */
function written(patched: WaterHandle | 'remount'): WaterHandle {
  if (patched === 'remount') throw new Error('the water asked to be built again');
  return patched;
}

describe('the water system', () => {
  it('builds a water mesh the entity can be picked by', () => {
    const { ctx } = context();
    const system = new WaterSystem();

    const handle = system.mount(LAKE, waterType.create(), ctx);

    expect(handle.objects).toHaveLength(1);
    expect(handle.water.isWaterSurface).toBe(true);
    expect(handle.water.userData[ENTITY_ID_KEY]).toBe('lake');
    // The reflector aims at the mesh itself, so nothing is parented under it.
    // three's addon adds a bare `Object3D` here.
    expect(handle.water.children).toHaveLength(0);
  });

  it('falls back to the built-in normal map, and shares one copy of it', () => {
    const { ctx } = context();
    const system = new WaterSystem();

    const first = system.mount(ENTITY_A, waterType.create(), ctx);
    const second = system.mount(ENTITY_B, waterType.create(), ctx);

    // `null` on the handle is what says "not mine to retire".
    expect(first.normalMap).toBeNull();
    const map = first.water.waterNormals.value;
    expect(second.water.waterNormals.value).toBe(map);

    // One for the project's files, whichever world draws them: Play makes no
    // second one, and another project has its own.
    const inPlay = systemContext(registries, { assets: ctx.assets });
    expect(new WaterSystem().mount(ENTITY_A, waterType.create(), inPlay).water.waterNormals.value).toBe(map);
    expect(new WaterSystem().mount(ENTITY_A, waterType.create(), context().ctx).water.waterNormals.value).not.toBe(map);
  });

  it('writes every uniform in place, keeping the mesh and its shader', () => {
    const { ctx } = context();
    const system = new WaterSystem();
    const component = waterType.create();

    const mounted = system.mount(LAKE, component, ctx);
    const patched = system.patch(
      mounted,
      component,
      { ...component, alpha: 0.5, size: 4, distortionScale: 7, waterColor: '#204060' },
      ctx,
    );

    expect(patched).not.toBe('remount');
    const handle = written(patched);
    // The same object throughout: whatever holds a reference to it — the
    // outline, the gizmo — is still pointing at the right thing.
    expect(handle.water).toBe(mounted.water);
    expect(handle.water.alpha.value).toBeCloseTo(0.5);
    expect(handle.water.size.value).toBeCloseTo(4);
    expect(handle.water.distortionScale.value).toBeCloseTo(7);
    expect(handle.water.waterColor.value.getHexString()).toBe('204060');
  });

  it('never remounts — not even for the reflection resolution', () => {
    const { ctx } = context();
    const system = new WaterSystem();
    const component = waterType.create();

    const mounted = system.mount(LAKE, component, ctx);
    const patched = system.patch(mounted, component, { ...component, resolutionScale: 1 }, ctx);

    // three's addon bakes this into the shader, so the surface had to be thrown
    // away and rebuilt. The fork keeps the reflector reachable.
    expect(patched).not.toBe('remount');
    expect(written(patched).water).toBe(mounted.water);
    expect(mounted.water.resolutionScale).toBe(1);
  });

  it('writes speed, direction and choppiness in place', () => {
    const { ctx } = context();
    const system = new WaterSystem();
    const component = waterType.create();

    const mounted = system.mount(LAKE, component, ctx);
    const patched = system.patch(
      mounted,
      component,
      { ...component, speed: 2.5, direction: Math.PI / 2, choppiness: 3 },
      ctx,
    );

    const handle = written(patched);
    expect(handle.water).toBe(mounted.water);
    expect(handle.water.speed).toBeCloseTo(2.5);
    expect(handle.water.direction).toBeCloseTo(Math.PI / 2);
    expect(handle.water.choppiness.value).toBeCloseTo(3);
  });

  it('takes the sun the scene resolves — the sky\'s, a light\'s, else the sky\'s — or its own', () => {
    const sun: Sun = { direction: [0, 1, 0], color: '#ff0000' };
    const { ctx } = context();
    sunOf(ctx).provide(null, { sun: () => sun });
    const system = new WaterSystem();

    const linked = system.mount(LAKE, waterType.create(), ctx);
    expect(linked.water.sunColor.value.getHexString()).toBe('ff0000');
    expect(linked.water.sunDirection.value.y).toBeCloseTo(1);

    const own = system.mount(
      POND,
      { ...waterType.create(), sun: { kind: 'custom', direction: [1, 0, 0], color: '#00ff00' } },
      ctx,
    );
    expect(own.water.sunColor.value.getHexString()).toBe('00ff00');
    expect(own.water.sunDirection.value.x).toBeCloseTo(1);

    // A light the scene no longer holds lights it as the sky does.
    const gone = system.mount(POND, { ...waterType.create(), sun: { kind: 'light', entity: fixedId('entity', 'gone') } }, ctx);
    expect(gone.water.sunColor.value.getHexString()).toBe('ff0000');
    expect(gone.water.sunDirection.value.y).toBeCloseTo(1);
  });

  it('gives back the geometry, the material and the reflection targets', () => {
    const { ctx, arena } = context();
    const system = new WaterSystem();

    const handle = system.mount(LAKE, waterType.create(), ctx);
    expect(arena.sizes.geometries).toBe(1);

    let disposed = 0;
    handle.water.material.addEventListener('dispose', () => (disposed += 1));

    system.unmount(handle, ctx);
    // Retired, not freed: a buffer the in-flight frame may still be reading.
    expect(disposed).toBe(0);
    arena.flush();
    expect(disposed).toBe(1);
    expect(arena.sizes.geometries).toBe(0);
    // The geometry came from the pool and outlives the surface, so the surface
    // must not have taken it with it.
    expect(handle.geometry.attributes['position']).toBeDefined();
  });
});

/** The surface drawn for an entity. */
function surfaceOf({ binder }: { readonly binder: SceneBinder }, entityId: EntityId): WaterSurface {
  const surface = binder.getObject(entityId)?.children.find((child) => child instanceof WaterSurface);
  if (!(surface instanceof WaterSurface)) throw new Error('The water drew no surface.');
  return surface;
}

const rounded = (direction: readonly number[]) => direction.map((value) => +value.toFixed(6));

describe('the sun of a water', () => {
  it('is the light it is linked to, or the sky', () => {
    const lamp = createLightEntity('directional');
    lamp.entity.transform.rotation = [0, Math.PI / 2, 0];
    const lit = createWaterEntity();
    const skyLit = createWaterEntity();
    for (const component of [...lamp.components, ...lit.components]) {
      if (component.type === 'light') component.color = '#ff8800';
      if (component.type === 'water') component.sun = { kind: 'light', entity: lamp.entity.id };
    }
    const document = sceneWith([lamp, lit, skyLit]);
    const binder = new SceneBinder(binderOptions(registries));
    onTestFinished(() => binder.dispose());
    binder.sync(document);

    expect(surfaceOf({ binder }, lit.entity.id).sunDirection.value.x).toBeCloseTo(1);
    expect(surfaceOf({ binder }, lit.entity.id).sunColor.value.getHexString()).toBe('ff8800');
    // Mounted before the environment is claimed, and still lit by the sky.
    expect(rounded(surfaceOf({ binder }, skyLit.entity.id).sunDirection.value.toArray())).toEqual(
      rounded(skySunDirection(document.environment.sky)),
    );
  });

  it('is the sky of its own scene, one that is building included, whatever the active one', async () => {
    const world = await World.play({
      time: new StudioTime(),
      registries,
      assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
      settings: noOverrides(),
    });
    onTestFinished(() => world.dispose());
    const scene = (name: string, templates: readonly EntityTemplate[]): SceneDoc => ({ ...sceneWith(templates), id: createSceneId(), name });
    const loaded = async (document: SceneDoc): Promise<LoadedScene> => {
      const loading = world.loadScene(document);
      await loading.ready;
      return loading;
    };
    const pond = createWaterEntity();
    const plain = scene('Plain', [pond]);
    const water = createWaterEntity();
    const sea = scene('Sea', [water]);
    sea.environment = { ...sea.environment, sky: { ...plain.environment.sky, elevation: 45, azimuth: 90 } };
    const first = await loaded(plain);
    world.setActiveScene(first);
    world.startScene(first);

    const second = await loaded(sea);
    const sunOn = ({ entity }: EntityTemplate) => rounded(surfaceOf(world, entity.id).sunDirection.value.toArray());
    expect(sunOn(water)).toEqual(rounded(skySunDirection(sea.environment.sky)));
    // One of the scene playing, changed meanwhile, reads its own sky.
    for (const component of pond.components) world.putComponent(pond.entity.id, { ...component });
    world.frame(1 / 60);
    expect(sunOn(pond)).toEqual(rounded(skySunDirection(plain.environment.sky)));
    expect(world.document.environment).toBe(plain.environment);

    world.startScene(second);
    world.setActiveScene(second);
    expect(world.activeScene).toBe(second);
    expect(world.document.environment).toBe(sea.environment);
  });
});

/*
 * A holder that forgets to give back pins its file for the life of the window:
 * the cache frees nothing something still holds.
 */
describe('the normal map of a water', () => {
  it('is given back once it is unmounted, a frame later', async () => {
    stubImages();
    const RIPPLES = fixedId('asset', 'ripples');
    const assets = new AssetCache(registries, { resolver: filesOf(registries, () => 'http://127.0.0.1/ripples.png'), idleBudgetBytes: 0 });
    const ctx = systemContext(registries, { assets });
    const system = new WaterSystem();
    const lake = system.mount(LAKE, { ...waterType.create(), normalMapId: RIPPLES }, ctx);
    await assertDefined(lake.normalMap, 'the hold').ready;
    expect(assets.stats.held).toBe(1);

    system.unmount(lake, ctx);
    // The frame in flight may still be sampling it.
    expect(assets.stats.held).toBe(1);
    ctx.arena.flush();

    expect(assets.stats).toEqual({ entries: 0, held: 0, idleBytes: 0 });
  });
});
