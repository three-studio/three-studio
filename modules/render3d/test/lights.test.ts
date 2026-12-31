import { fixedId, type EntityId, type EntityTemplate } from '@three-studio/core';
import {
  createCameraEntity,
  createLight,
  createLightEntity,
  render3dShadowMapSize,
  type LightComponent,
} from '@three-studio/render3d/core';
import { AssetCache, NULL_ASSET_RESOLVER, SceneBinder } from '@three-studio/runtime';
import {
  Color,
  DirectionalLight,
  HemisphereLight,
  Light,
  PointLight,
  ProjectorLight,
  RectAreaLight,
  SpotLight,
  Vector3,
  type Object3D,
} from 'three/webgpu';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { sceneWith, settingsWith } from '../../../packages/core/test/fixtures';
import { filesOf, stubImages } from '../../../packages/runtime/test/assetFixtures';
import { binderOptions } from '../../../packages/runtime/test/binders';
import { standInForTheBrowser, takeTheBrowserBack, worldRigOn } from '../../../packages/runtime/test/worldRig';
import { LightSystem } from '../src/runtime/light/system';
import { SunService, sunOf } from '../src/runtime/sun';
import { drawnContext } from './context';
import { gameRegistries } from './registries';

/*
 * What a light draws: what an edit writes on the one already built, whose shadow
 * map is what costs, the image a projector throws, and the sun it is for what
 * asks.
 */

const registries = gameRegistries();

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);
afterEach(() => {
  vi.restoreAllMocks();
});

const SUN = fixedId('entity', 'sun');
const SKY = fixedId('entity', 'sky');
const CASTER = fixedId('entity', 'caster');
const WINDOW = fixedId('entity', 'window');
const PROJECTOR = fixedId('entity', 'projector');

/** What a light is mounted with: a map of 1024 for each shadow, and no file unless a test gives it one. */
function context(assets = new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 })) {
  const ctx = drawnContext(registries, { assets, settings: settingsWith([render3dShadowMapSize, '1024']) });
  return { ctx, arena: ctx.arena };
}

/** The light a component built, as the class of its kind. */
function lightAs<T extends Light>(type: new (...args: never[]) => T, light: Object3D): T {
  if (!(light instanceof type)) throw new Error(`not a ${type.name}`);
  return light;
}

/** The shadow of a light that casts one. */
function shadowOf(light: Object3D) {
  if (light instanceof DirectionalLight || light instanceof PointLight || light instanceof SpotLight) return light.shadow;
  throw new Error('the light casts no shadow');
}

describe('the light system', () => {
  const LIGHT_KINDS = [
    'ambient',
    'hemisphere',
    'directional',
    'point',
    'spot',
    'rectArea',
    'projector',
  ] as const satisfies readonly LightComponent['kind'][];

  it.each(LIGHT_KINDS.filter((kind) => kind !== 'hemisphere'))(
    'builds a %s light on its entity origin, not where three puts it',
    (kind) => {
      /*
       * `DirectionalLight`, `SpotLight` and `HemisphereLight` construct at
       * `(0, 1, 0)` so that a light added straight to a scene shines downward.
       * Here the entity's transform places it, and that default left the light
       * a metre above the entity holding it — the gizmo, the marker and the
       * outline on the entity, and the light itself somewhere else. It also
       * moved the shadow camera, which is centred on the light's position.
       */
      const { ctx } = context();
      const handle = new LightSystem().mount(SUN, createLight(kind), ctx);

      expect(handle.light.position.toArray()).toEqual([0, 0, 0]);
    },
  );

  it('leaves a hemisphere light its up vector, because that is its direction', () => {
    /*
     * The exception to the rule above, and the one place where moving a light
     * to its entity's origin is destructive rather than tidy.
     *
     * `HemisphereLightNode` builds the sky-to-ground axis as
     * `normalize(worldPosition)`. At the origin that normalises a zero vector,
     * which is undefined in WGSL: the irradiance comes back NaN, and NaN added
     * to a fragment's running irradiance blacks out the fragment — every
     * surface and every other light with it. The starter scene ships a
     * hemisphere light, so the whole viewport went black and deleting that one
     * light "fixed the lighting".
     */
    const { ctx } = context();
    const handle = new LightSystem().mount(SKY, createLight('hemisphere'), ctx);

    expect(handle.light.position.toArray()).toEqual([0, 1, 0]);
    expect(handle.light.position.length()).toBeGreaterThan(0);
  });

  it('writes scalars onto the light it already built', () => {
    const { ctx } = context();
    const system = new LightSystem();
    const component = createLight('directional');
    const handle = system.mount(SUN, component, ctx);

    const patched = system.patch(handle, component, { ...component, intensity: 9 }, ctx);

    // A directional light owns a shadow map of the project's size squared and
    // only `dispose()` frees it. Rebuilding on every edit allocated one per
    // frame of a slider drag and abandoned the last.
    expect(patched).not.toBe('remount');
    expect(patched === 'remount' ? null : patched.light).toBe(handle.light);
    expect(lightAs(DirectionalLight, handle.light).intensity).toBe(9);
  });

  it('asks to be remounted when the kind changes, because that is another class', () => {
    const { ctx } = context();
    const system = new LightSystem();
    const component = createLight('directional');
    const handle = system.mount(SUN, component, ctx);

    expect(system.patch(handle, component, createLight('hemisphere'), ctx)).toBe('remount');
    expect(handle.light).toBeInstanceOf(DirectionalLight);

    const remounted = system.mount(SUN, createLight('hemisphere'), ctx);
    expect(remounted.light).toBeInstanceOf(HemisphereLight);
  });

  it('retires the light rather than disposing it where it stands', () => {
    const { ctx, arena } = context();
    const system = new LightSystem();
    const handle = system.mount(SUN, createLight('point'), ctx);

    let disposed = 0;
    vi.spyOn(lightAs(PointLight, handle.light), 'dispose').mockImplementation(() => void (disposed += 1));

    system.unmount(handle, ctx);
    expect(disposed).toBe(0);
    arena.flush();
    expect(disposed).toBe(1);
  });

  it('sizes the shadow map of every kind that casts one, not just the sun', () => {
    /*
     * `mapSize` used to be written on the directional branch alone. A point and
     * a spot light are both born casting, so they ran at three's default 512
     * while the directional beside them ran at the project's setting — no error,
     * no log, just shadows that were softer on some lights than on others for a
     * reason nothing in the document named.
     */
    const system = new LightSystem();
    for (const kind of ['directional', 'point', 'spot', 'projector'] as const) {
      const { ctx } = context();
      const handle = system.mount(CASTER, createLight(kind), ctx);
      const shadow = shadowOf(handle.light);

      expect(shadow.mapSize.toArray(), kind).toEqual([1024, 1024]);
      expect(shadow.camera.near, kind).toBe(0.5);
      expect(shadow.camera.far, kind).toBe(500);
    }
  });

  it('has no shadow to configure on an area light, and does not invent one', () => {
    // three shades a rect area light with linearly transformed cosines and gives
    // it no shadow path at all. `applyShadow` tests for the object rather than
    // listing kinds, so this is what stops it writing onto `undefined`.
    const { ctx } = context();
    const system = new LightSystem();
    const component = { ...createLight('rectArea'), castShadow: true };
    const handle = system.mount(WINDOW, component, ctx);

    expect(handle.light).toBeInstanceOf(RectAreaLight);
    expect(Reflect.get(handle.light, 'shadow')).toBeUndefined();

    // Nor when it is edited: three builds the shadow of any light that says it
    // casts, and found none on this one.
    system.patch(handle, component, { ...component, intensity: 9 }, ctx);
    expect(handle.light.castShadow).toBe(false);
  });

  it('carries the rectangle onto an area light, and edits it in place', () => {
    const { ctx } = context();
    const system = new LightSystem();
    const component = { ...createLight('rectArea'), width: 4, height: 2 };
    const handle = system.mount(WINDOW, component, ctx);
    expect(lightAs(RectAreaLight, handle.light).width).toBe(4);

    const patched = system.patch(handle, component, { ...component, height: 7 }, ctx);

    expect(patched).not.toBe('remount');
    expect(lightAs(RectAreaLight, handle.light).height).toBe(7);
  });

  it('writes a shadow setting without throwing the shadow map away', () => {
    /*
     * The whole point of `patch` over a rebuild, applied to the fields that were
     * previously set at construction and never again: before this, dragging the
     * bias slider changed the document and nothing else until the light happened
     * to be remounted for some other reason.
     */
    const { ctx } = context();
    const system = new LightSystem();
    const component = createLight('directional');
    const handle = system.mount(SUN, component, ctx);

    const next = { ...component, shadow: { ...component.shadow, bias: -0.0004, orthoSize: 40 } };
    const patched = system.patch(handle, component, next, ctx);

    expect(patched).not.toBe('remount');
    const { shadow } = lightAs(DirectionalLight, handle.light);
    expect(shadow.bias).toBe(-0.0004);
    expect(shadow.camera.right).toBe(40);
    // Read off the projection matrix rather than the camera, because that is
    // what three renders the shadow through — and it is not rebuilt on its own.
    expect(shadow.camera.projectionMatrix.elements[0]).toBeCloseTo(1 / 40);
  });

  it('swaps a projector cookie in place, and retires the one it replaces', () => {
    stubImages();
    const GOBO_A = fixedId('asset', 'gobo-a');
    const GOBO_B = fixedId('asset', 'gobo-b');
    const urls = new Map([
      [GOBO_A, 'http://127.0.0.1/gobo-a.png'],
      [GOBO_B, 'http://127.0.0.1/gobo-b.png'],
    ]);
    const assets = new AssetCache(registries, { resolver: filesOf(registries, (id) => urls.get(id) ?? null), idleBudgetBytes: 0 });
    const { ctx, arena } = context(assets);

    const system = new LightSystem();
    const component = { ...createLight('projector'), mapId: GOBO_A };
    const handle = system.mount(PROJECTOR, component, ctx);

    const first = lightAs(ProjectorLight, handle.light).map;
    expect(first).not.toBeNull();
    expect(handle.cookie?.texture).toBe(first);

    let disposed = 0;
    first?.addEventListener('dispose', () => void (disposed += 1));

    const patched = system.patch(handle, component, { ...component, mapId: GOBO_B }, ctx);

    // Not a remount: a light's shadow map costs far more than a texture, and
    // changing which picture it throws should not cost one.
    expect(patched).not.toBe('remount');
    expect(lightAs(ProjectorLight, handle.light).map).not.toBe(first);
    // Retired, not disposed where it stands — a frame already encoding may still
    // be sampling it.
    expect(disposed).toBe(0);
    arena.flush();
    expect(disposed).toBe(1);
  });

  it('gives a projector no cookie when its slot is empty', () => {
    const { ctx } = context();
    const handle = new LightSystem().mount(PROJECTOR, createLight('projector'), ctx);

    expect(lightAs(ProjectorLight, handle.light).map).toBeNull();
    expect(handle.cookie).toBeNull();
    // `null` rather than `0`: three reads the aspect off the texture when it is
    // not set, and `0` would be an aspect of zero.
    expect(lightAs(ProjectorLight, handle.light).aspect).toBeNull();
  });
});

/** A binder with this scene synced, gone with the test. */
function bound(...templates: readonly EntityTemplate[]): SceneBinder {
  const binder = new SceneBinder(binderOptions(registries, { settings: settingsWith([render3dShadowMapSize, '1024']) }));
  onTestFinished(() => binder.dispose());
  binder.sync(sceneWith(templates));
  return binder;
}

/** An entity with these fields of its light changed, its components new objects as an edit leaves them. */
const edited = ({ entity, components }: EntityTemplate, fields: Partial<LightComponent>): EntityTemplate => ({
  entity,
  components: components.map((component) => (component.type === 'light' ? { ...component, ...fields } : component)),
});

/** The light bound for an entity. */
const lightOf = (binder: SceneBinder, entityId: EntityId) =>
  binder.getObject(entityId)?.children.find((child) => child instanceof Light);

/*
 * A light allocates a shadow map render target, `shadowMapSize` squared and
 * up to 4096, that only its `dispose()` frees. Every change to a component
 * array rebuilt the object, so dragging an intensity slider allocated one per
 * frame and abandoned the last.
 */
describe('editing a light', () => {
  /** The light bound for this entity, and how many times it has been disposed. */
  function watch(binder: SceneBinder, entityId: EntityId) {
    const light = lightOf(binder, entityId);
    if (!light) throw new Error('no light bound');
    const dispose = vi.spyOn(light, 'dispose');
    return {
      light,
      get disposed() {
        return dispose.mock.calls.length;
      },
    };
  }

  it('keeps the same object across twenty scalar edits', () => {
    const entity = createLightEntity('point');
    const binder = bound(entity);

    const watched = watch(binder, entity.entity.id);

    for (let step = 1; step <= 20; step++) {
      // A new component array each time, exactly as immer produces on a drag.
      binder.sync(sceneWith([edited(entity, { intensity: step })]));
    }

    // One light, patched twenty times — not twenty lights and nineteen orphaned
    // shadow maps.
    expect(lightOf(binder, entity.entity.id)).toBe(watched.light);
    expect(watched.disposed).toBe(0);
    expect(watched.light.intensity).toBe(20);
  });

  it("casts its shadow at the project's map size", () => {
    const entity = createLightEntity('point');
    const light = lightOf(bound(entity), entity.entity.id);
    expect(light instanceof PointLight && light.shadow.mapSize.x).toBe(1024);
  });

  it('rebuilds when the kind changes, because that is a different class', () => {
    const entity = createLightEntity('point');
    const binder = bound(entity);
    const first = lightOf(binder, entity.entity.id);

    binder.sync(sceneWith([edited(entity, { kind: 'spot' })]));

    expect(lightOf(binder, entity.entity.id)).not.toBe(first);
  });

  it('frees the light when its entity goes', () => {
    const entity = createLightEntity('directional');
    const binder = bound(entity);
    const watched = watch(binder, entity.entity.id);

    binder.sync(sceneWith([]));
    // Retired, not freed: a buffer the in-flight frame may still be encoding.
    expect(watched.disposed).toBe(0);
    binder.beginFrame();
    expect(watched.disposed).toBe(1);
  });
});

describe('the lights of a scene', () => {
  it('say a scene with none renders black, and nothing of one lit', async () => {
    const worldRig = worldRigOn(gameRegistries());
    const dark = await worldRig([createCameraEntity()]);
    const lit = await worldRig([createCameraEntity(), createLightEntity('point')]);

    expect(dark.world.warnings).toContain(
      'This scene has no lights, so it renders black. While you edit, the Viewport lights it with a default light that Play and a build do not have.',
    );
    expect(lit.world.warnings.filter((line) => line.includes('no lights'))).toEqual([]);
  });
});

describe('the sun', () => {
  it('is what the sky and each light provide, until they stop', () => {
    const sun = new SunService();
    const lamp = fixedId('entity', 'lamp');
    const [direction, color] = [new Vector3(), new Color()];
    expect(sun.read(null, direction, color)).toBe(false);

    const sky = sun.provide(null, {
      read(to) {
        to.set(0, 1, 0);
        return true;
      },
    });
    const light = sun.provide(lamp, {
      read(to, its) {
        to.set(1, 0, 0);
        its.set('#ff0000');
        return true;
      },
    });
    expect(sun.read(null, direction, color)).toBe(true);
    expect(direction.toArray()).toEqual([0, 1, 0]);
    expect(sun.read(lamp, direction, color)).toBe(true);
    expect([...direction.toArray(), color.getHexString()]).toEqual([1, 0, 0, 'ff0000']);

    light.dispose();
    light.dispose();
    sky.dispose();
    expect(sun.read(lamp, direction, color)).toBe(false);
    expect(sun.read(null, direction, color)).toBe(false);
    // A sky may have none itself, as one that is an image.
    sun.provide(null, { read: () => false });
    expect(sun.read(null, direction, color)).toBe(false);
  });

  it('follows a light that turns and changes colour, until it goes', () => {
    const lamp = edited(createLightEntity('directional'), { color: '#ff8800' });
    /** The lamp as an edit makes it: new objects, which is what the binder patches by. */
    const turnedTo = (y: number, fields: Partial<LightComponent> = {}): EntityTemplate => {
      const { entity, components } = edited(lamp, fields);
      return { entity: { ...entity, transform: { ...entity.transform, rotation: [0, y, 0], scale: [3, 3, 3] } }, components };
    };
    const binder = bound(turnedTo(Math.PI / 2));
    /** As the next frame reads it, or nothing where there is none. */
    const read = () => {
      const [direction, color] = [new Vector3(), new Color()];
      binder.context.scene.updateMatrixWorld();
      const there = sunOf(binder.context).read(lamp.entity.id, direction, color);
      return there && [...direction.toArray().map((value) => Math.round(value * 1e6) / 1e6 + 0), color.getHexString()];
    };
    expect(read()).toEqual([1, 0, 0, 'ff8800']);

    binder.sync(sceneWith([turnedTo(-Math.PI / 2, { color: '#00ff00' })]));
    expect(read()).toEqual([-1, 0, 0, '00ff00']);

    binder.sync(sceneWith([]));
    expect(read()).toBe(false);
  });
});
