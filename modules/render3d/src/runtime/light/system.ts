import type { Disposable, EntityId, Hex } from '@three-studio/core';
import { renderingShadowMapSize, type LightComponent } from '@three-studio/render3d/core';
import {
  ComponentSystem,
  ENTITY_ID_KEY,
  defineSystem,
  holdTexture,
  sunOf,
  type Sun,
  type SunSource,
  type SystemContext,
  type SystemHandle,
  type TextureHold,
} from '@three-studio/runtime';
import {
  AmbientLight,
  Color,
  DirectionalLight,
  HemisphereLight,
  Light,
  OrthographicCamera,
  PointLight,
  ProjectorLight,
  RectAreaLight,
  SpotLight,
  Vector3,
  type Object3D,
} from 'three/webgpu';
import { batchesOf } from '../batches';
import { areaLightTables } from './areaTables';

export interface LightHandle extends SystemHandle {
  light: Light;
  kind: LightComponent['kind'];
  /**
   * The projector's cookie: its own texture, held by this handle — the asset
   * cache shares the decoded image, not the `Texture`. `null` for every other
   * kind, and for a projector whose slot is empty or whose asset is missing.
   */
  cookie: TextureHold | null;
  /** What `cookie` was taken from, so `patch` can tell a swap from a no-op. */
  mapId: string | null;
  /** The light as a sun, in the colour `patch` keeps current. */
  readonly sun: LightSun;
  /** Its place in the sun service, given back at unmount. */
  readonly provided: Disposable;
  readonly objects: readonly Object3D[];
}

/**
 * The light, and the shadow map it owns.
 *
 * The costly case lives here, and it is why the `patch`/`'remount'` contract is worth
 * having at all: a directional, spot or point light allocates a render target of
 * `shadowMapSize` squared — 2048 by default, up to 4096 — and only
 * `light.dispose()` frees it. Rebuilding on every edit meant dragging an
 * intensity slider allocated a fresh shadow map per frame and abandoned the last
 * one. Sixty a second, none of them freed.
 */
export class LightSystem extends ComponentSystem<LightComponent, LightHandle> {
  /** How many lights it drew: none is a scene that renders black. */
  private lights = 0;
  /** Settled once the last area light it built is drawn, or cannot be: those before it are by then. */
  private shaded = Promise.resolve();

  mount(entityId: EntityId, component: LightComponent, ctx: SystemContext): LightHandle {
    this.lights += 1;
    const light = buildLight(component);
    if (light instanceof RectAreaLight) this.showOnceShaded(light);
    applyShadow(light, component, ctx);
    const cookie = applyCookie(light, component, ctx, null);
    /*
     * On its entity's origin, and not where three put it.
     *
     * `DirectionalLight`, `SpotLight` and `HemisphereLight` all construct at
     * `(0, 1, 0)` — `this.position.copy(Object3D.DEFAULT_UP)` — so that a light
     * added straight to a scene shines downward instead of sitting inside the
     * floor. Here the entity's transform is what places it, and that default put
     * every light of those three kinds **one metre above the entity holding
     * it**: the gizmo, the marker and the outline sat on the entity while the
     * light itself, and anything drawn from it, sat a metre away.
     *
     * Visible as a helper that would not line up. Real beyond the helper: a
     * directional light's shadow camera is centred on its position, so the
     * shadows were cast from somewhere the document never named — and the
     * document is what is authoritative.
     *
     * A hemisphere light is the exception, and not a cosmetic one. Its position
     * is not a place: `HemisphereLightNode` builds the sky-to-ground axis as
     * `normalize(worldPosition)`, so the origin is a zero vector to normalise.
     * That is undefined in WGSL, the irradiance it contributes comes back NaN,
     * and NaN added to a fragment's accumulated irradiance takes the whole
     * fragment to black — every surface, every other light in the scene
     * included. The starter scene ships a hemisphere light called "sky", so the
     * symptom was every new project rendering pitch black until that one light
     * was deleted, which is an alarming way to find this out. Its `(0, 1, 0)`
     * stays, and means up.
     */
    if (component.kind !== 'hemisphere') light.position.set(0, 0, 0);
    light.userData[ENTITY_ID_KEY] = entityId;
    // What a water linked to this light is lit by.
    const sun = new LightSun(light, component.color);
    return {
      light,
      kind: component.kind,
      cookie,
      mapId: component.mapId,
      sun,
      provided: sunOf(ctx).provide(entityId, sun),
      objects: [light],
    };
  }

  /**
   * Scalars are written on; a change of `kind` is not.
   *
   * A hemisphere light and a spot light are different classes, so there is
   * nothing to write onto. Saying `'remount'` rather than rebuilding quietly is
   * what lets the caller free the shadow map the old one holds.
   *
   * A projector's cookie is swapped in place rather than answered with
   * `'remount'`, even though it is a resource: remounting throws away the shadow
   * map, which is the whole subject above. Changing which texture a light
   * throws should not cost a shadow-map reallocation.
   */
  patch(
    handle: LightHandle,
    _previous: LightComponent,
    next: LightComponent,
    ctx: SystemContext,
  ): LightHandle | 'remount' {
    if (handle.kind !== next.kind) return 'remount';

    const { light } = handle;
    applyScalars(light, next);
    applyShadow(light, next, ctx);
    handle.sun.color = next.color;

    if (handle.mapId === next.mapId) return handle;
    const cookie = applyCookie(light, next, ctx, handle.cookie);
    return { ...handle, cookie, mapId: next.mapId };
  }

  unmount(handle: LightHandle, ctx: SystemContext): void {
    this.lights -= 1;
    handle.provided.dispose();
    batchesOf(ctx).castShadow(handle.light, false);
    ctx.arena.retire(handle.light);
    if (handle.cookie) ctx.arena.retire(handle.cookie);
  }

  /** Resolves once every area light has the tables it is shaded with, so that a scene starts lit. */
  override whenLoaded(): Promise<void> {
    return this.shaded;
  }

  /**
   * Keeps an area light out of the draw until three has the tables it is shaded
   * with: at once, but for the first ones of a page. Hidden rather than hung
   * later, so that it is where its entity is all along, for its helper and for a
   * water it lights.
   */
  private showOnceShaded(light: RectAreaLight): void {
    const tables = areaLightTables();
    if (tables === true) return;
    light.visible = false;
    this.shaded = tables.then((came) => {
      light.visible = came;
    });
  }

  /**
   * A scene with no light at all renders black, and nothing else says so.
   *
   * Silent at runtime, and worse than silent: while it is edited, the Viewport
   * lights such a scene with a default pair of its own, so the author has
   * already seen it lit. What is named here is therefore the difference, not
   * the absence: the condition on which the editor's `defaultLights` drawing
   * shows its pair, said from the side that does not have it.
   */
  override diagnose(): readonly string[] {
    if (this.lights > 0) return [];
    return [
      'This scene has no lights, so it renders black. While you edit, the Viewport lights it with a default light that Play and a build do not have.',
    ];
  }
}

/** What a light already built takes from its component as it is, each class what it has. A projector is a spot. */
function applyScalars(light: Light, def: LightComponent): void {
  light.color.set(def.color);
  light.intensity = def.intensity;
  if (light instanceof HemisphereLight) light.groundColor.set(def.groundColor);
  if (light instanceof PointLight || light instanceof SpotLight) {
    light.distance = def.distance;
    light.decay = def.decay;
  }
  if (light instanceof SpotLight) {
    light.angle = def.angle;
    light.penumbra = def.penumbra;
  }
  if (light instanceof RectAreaLight) {
    light.width = def.width;
    light.height = def.height;
  }
}

/**
 * The class, and nothing that can be written after construction.
 *
 * Shadows are `applyShadow`'s and the cookie is `applyCookie`'s, so that `patch`
 * reaches them too — the shadow settings used to be set here alone, which meant
 * they existed only for as long as nobody edited the light.
 */
function buildLight(def: LightComponent): Light {
  const color = new Color(def.color);
  switch (def.kind) {
    case 'ambient':
      return new AmbientLight(color, def.intensity);
    case 'hemisphere':
      return new HemisphereLight(color, new Color(def.groundColor), def.intensity);
    case 'directional': {
      const light = new DirectionalLight(color, def.intensity);
      aimAlongLocalForward(light);
      return light;
    }
    case 'point':
      return new PointLight(color, def.intensity, def.distance, def.decay);
    case 'spot': {
      const light = new SpotLight(color, def.intensity, def.distance, def.angle, def.penumbra, def.decay);
      aimAlongLocalForward(light);
      return light;
    }
    case 'rectArea':
      // No target and no aiming: the rectangle emits from its own -Z face, so
      // the entity's rotation is already the whole of its orientation.
      return new RectAreaLight(color, def.intensity, def.width, def.height);
    case 'projector': {
      const light = new ProjectorLight(color, def.intensity, def.distance, def.angle, def.penumbra, def.decay);
      aimAlongLocalForward(light);
      return light;
    }
  }
}

/**
 * The shadow map and how it is sampled, for whichever kinds have one.
 *
 * Called from `mount` *and* `patch`, which is the correction of two faults at
 * once. `mapSize` used to be set on the directional branch alone, so a point or
 * a spot light — both of which are born casting — ran at three's 512 while the
 * directional beside it ran at the project's 2048, with nothing anywhere saying
 * so. And nothing re-applied any of it on an edit, so a shadow setting would
 * have taken effect only on a remount, which `patch` exists to avoid.
 *
 * An ambient, a hemisphere and a rect area light have no `shadow` at all, and
 * are never told to cast: three would build the shadow of one that says it does.
 */
function applyShadow(light: Light, def: LightComponent, ctx: SystemContext): void {
  if (!(light instanceof DirectionalLight || light instanceof PointLight || light instanceof SpotLight)) return;

  light.castShadow = def.castShadow;
  batchesOf(ctx).castShadow(light, def.castShadow);
  const { shadow } = light;
  const size = Number(ctx.settings.get(renderingShadowMapSize));
  shadow.mapSize.set(size, size);
  shadow.bias = def.shadow.bias;
  shadow.normalBias = def.shadow.normalBias;
  shadow.radius = def.shadow.radius;
  shadow.blurSamples = def.shadow.blurSamples;

  const camera = shadow.camera;
  camera.near = def.shadow.near;
  camera.far = def.shadow.far;
  if (camera instanceof OrthographicCamera) {
    // The directional light's shadow camera is a box, not a frustum: what it
    // does not enclose simply casts nothing, which reads as a light that has
    // stopped working rather than as a setting to raise.
    const half = def.shadow.orthoSize;
    camera.left = -half;
    camera.right = half;
    camera.top = half;
    camera.bottom = -half;
  }
  if (light instanceof SpotLight) light.shadow.focus = def.shadow.focus;
  // Near, far and the extents are all read off the projection matrix, which
  // three does not rebuild on its own.
  camera.updateProjectionMatrix();
}

/**
 * The projector's cookie, held from the shared image by the handle that gets
 * it back.
 *
 * `previous` is retired rather than given back on the spot: a frame already
 * encoding may still sample its texture. Same contract as a material's texture
 * slots in `material.ts`, and the arena is the one place that knows when it is
 * safe.
 */
function applyCookie(
  light: Light,
  def: LightComponent,
  ctx: SystemContext,
  previous: TextureHold | null,
): TextureHold | null {
  if (!(light instanceof ProjectorLight)) return null;
  if (previous) ctx.arena.retire(previous);

  light.aspect = def.aspect > 0 ? def.aspect : null;
  const cookie = def.mapId === null ? null : holdTexture(ctx.assets, def.mapId);
  light.map = cookie?.texture ?? null;
  return cookie;
}

/**
 * three aims directional and spot lights at a separate `target` object which,
 * by default, sits at the world origin — so rotating the entity would do
 * nothing. Parenting the target under the light makes the beam follow the
 * entity's rotation, which is what an author expects from a transform gizmo.
 */
function aimAlongLocalForward(light: DirectionalLight | SpotLight): void {
  light.target.position.set(0, 0, -1);
  light.add(light.target);
}

/** Scratch for a light's world basis. Module-scope so it allocates once. */
const _x = new Vector3();
const _y = new Vector3();
const _z = new Vector3();

/** A light as a sun: where its entity points it, in its colour, read when it is asked. */
class LightSun implements SunSource {
  constructor(
    private readonly light: Object3D,
    public color: Hex,
  ) {}

  sun(): Sun {
    // +Z, because the light shines along -Z and the sun's direction points
    // back at it. The light sits on its entity unrotated — its target is a
    // child — so its world basis is its entity's; normalised, since the matrix
    // carries the scale too.
    this.light.updateWorldMatrix(true, false);
    this.light.matrixWorld.extractBasis(_x, _y, _z);
    _z.normalize();
    return { direction: [_z.x, _z.y, _z.z], color: this.color };
  }
}

export const lightSystem = defineSystem('light', () => new LightSystem());
