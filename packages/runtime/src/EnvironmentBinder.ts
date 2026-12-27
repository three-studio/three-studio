import {
  fixedId,
  skySunDirection,
  type AssetId,
  type Disposable,
  type EnvironmentDef,
  type SceneDoc,
} from '@three-studio/core';
import {
  Color,
  DataTexture,
  EquirectangularReflectionMapping,
  Fog,
  FogExp2,
  LinearSRGBColorSpace,
  SRGBColorSpace,
  type Texture,
} from 'three/webgpu';
import { holdTexture, type TextureHold } from './assets/holdTexture';
import { defineDrawing, type Drawing } from './drawings';
import type { SystemContext } from './systems/ComponentSystem';
import { ProceduralSky } from './systems/sky';
import type { Backdrop, ImageLight, SceneSlot, SlotClaim } from './world/slots';
import { sunOf } from './world/sun';

/** The two slots an equirectangular image can fill: what is behind the scene, or what lights it. */
type ImageSlot = 'background' | 'environment';

/** An equirectangular image, held, and how many slots are showing it. */
interface EnvironmentMap {
  readonly assetId: AssetId;
  readonly hold: TextureHold;
  /** The asset cache has forgotten it: up until its new load has landed, and taken by no slot again. */
  forgotten: boolean;
  /**
   * Zero while the image is loading and no slot has swapped to it yet — see
   * `want`. An entry that reaches zero, or that no slot ever shows, is retired
   * by `dropUnclaimed`.
   */
  users: number;
}

/**
 * The background, the image-based lighting, the analytic sky and the fog of the
 * world's document, which are no entity's: claimed for the active scene, whose
 * environment the document's is.
 *
 * Whatever this lets go of goes to the world's one retire queue: a buffer freed
 * while the previous frame may still be reading it is a crash, not a dropped
 * frame.
 */
export class EnvironmentBinder implements Drawing {
  constructor(private readonly ctx: SystemContext) {}

  /** What it claims: the background from the first document on, the light and the fog while the document has one. */
  private background: SlotClaim<Backdrop> | null = null;
  private light: SlotClaim<ImageLight> | null = null;
  private fog: SlotClaim<Fog | FogExp2> | null = null;

  /** The sky the scene's sun comes from, as the last document read says; `null` before the first. */
  private skySettings: EnvironmentDef['sky'] | null = null;
  /** The sky's place in the sun service, taken at the first read and given back on `dispose`. */
  private skySun: Disposable | null = null;

  /**
   * Reads the sky the scene's sun comes from: white, from the sky's own sun.
   * Before any entity, since a water lit by the sky reads its sun as it mounts,
   * in a scene that builds hidden too, whose environment is not the one shown.
   */
  beforeSync({ environment }: SceneDoc): void {
    this.skySettings = environment.sky;
    this.skySun ??= sunOf(this.ctx).provide(null, {
      sun: () => ({
        direction: this.skySettings === null ? [0, 1, 0] : skySunDirection(this.skySettings),
        color: '#ffffff',
      }),
    });
  }

  /** By identity: an edit, or another scene made active, hands over another environment. */
  afterSync({ environment }: SceneDoc): void {
    if (environment !== this.applied) this.apply(environment);
  }

  /** Every equirectangular image held, shared between the two slots. */
  private readonly maps = new Set<EnvironmentMap>();
  /** What each slot is showing right now. */
  private readonly shown = new Map<ImageSlot, EnvironmentMap>();
  /**
   * What each slot is waiting to show.
   *
   * A slot keeps its old image up while the new one decodes, so a change made
   * during that wait has to win: the arrival checks this before swapping
   * anything, and drops what it loaded if nothing wants it any more.
   */
  private readonly pending = new Map<ImageSlot, EnvironmentMap>();
  /** The environment last applied: what an image that lands later is shown with, and what one loaded again is applied with. */
  private applied: EnvironmentDef | null = null;
  /**
   * Reused rather than rebuilt, and this is not micro-optimisation.
   *
   * The WebGPU backend keys its background and fog nodes on **object identity**
   * — `NodeManager.updateFog` compares `sceneData.fog !== sceneFog`, and
   * `updateBackground` does the same — so a fresh `Color` or `Fog` per sync
   * rebuilds that node and recompiles every material program behind it. The
   * editor calls this on each notch of a slider, which made dragging the fog
   * density recompile the whole scene, per notch, for the length of the drag.
   *
   * Mutating instead is free: both nodes read their values through `reference`
   * uniforms bound to the object, so a written field arrives without a rebuild.
   */
  private readonly backgroundColor = new Color();
  private linearFog: Fog | null = null;
  private exponentialFog: FogExp2 | null = null;
  /** Built only for a scene that asks for an analytic sky; see `systems/sky`. */
  private sky: ProceduralSky | null = null;

  private apply(environment: EnvironmentDef): void {
    this.applied = environment;

    // Which image each of the two slots wants, resolved before either is
    // loaded: `environmentMode: 'background'` names the same asset as the sky,
    // and naming the same asset is what gets them one shared texture and one
    // prefiltered radiance map instead of two. See `want`.
    const skyImage =
      environment.backgroundMode === 'texture' ? environment.backgroundTexture : null;
    const lightImage =
      environment.environmentMode === 'none'
        ? null
        : environment.environmentMode === 'background'
          ? skyImage
          : environment.environmentTexture;

    // Both slots are resolved whichever mode is on, so that switching to the
    // analytic sky and back does not leave an image held by a slot nothing
    // reads. The captures decide what is *shown*, not what is loaded.
    this.want('background', skyImage);
    this.want('environment', lightImage);
    this.show(environment);
  }

  /** Claims the scene's slots for what is there now: at each change, and as an image lands. */
  private show(environment: EnvironmentDef): void {
    const { slots } = this.ctx;
    const showsSky = this.syncSky(environment);

    // One angle written into both, because a sky facing one way and reflections
    // facing another is a bug that reads as a lighting mistake — three keeps
    // them apart and this deliberately does not.
    //
    // But only into what is actually an image. The analytic sky is turned by
    // its own `azimuth`, which moves the sun with it; turning the capture as
    // well would spin the whole sky underneath the sun, from a control labelled
    // for textures. So a scene lit by an HDRI in front of a procedural sky —
    // which is a real arrangement — turns the HDRI and leaves the sky alone.
    const turnsBackground = environment.backgroundMode === 'texture';
    const turnsEnvironment =
      environment.environmentMode === 'texture' ||
      (environment.environmentMode === 'background' && turnsBackground);

    this.background = this.put(slots.background, this.background, {
      shown: showsSky
        ? // Nothing to draw here: the sky is a mesh in the scene, and it covers
          // whatever the renderer cleared to. Its blur and its intensity are
          // properties of `scene.background`, so both go with it — see the
          // Inspector, which stops offering them.
          null
        : // `Color.set` hands back the same instance, which is the point: see
          // `backgroundColor`.
          (this.shown.get('background')?.hold.texture ?? this.backgroundColor.set(environment.background)),
      blur: environment.backgroundBlur,
      intensity: environment.backgroundIntensity,
      rotation: turnsBackground ? environment.rotation : 0,
    });

    const image =
      environment.environmentMode === 'background' && showsSky
        ? this.skyRadiance(environment)
        : (this.shown.get('environment')?.hold.texture ?? null);
    this.light = this.put(
      slots.environment,
      this.light,
      environment.environmentMode === 'none'
        ? null
        : { image, intensity: environment.environmentIntensity, rotation: turnsEnvironment ? environment.rotation : 0 },
    );

    this.fog = this.put(slots.fog, this.fog, this.fogFor(environment));
  }

  /** Claims `slot` for `value`, or writes it on the claim already held, which `null` gives back. */
  private put<T>(slot: SceneSlot<T>, claim: SlotClaim<T> | null, value: T | null): SlotClaim<T> | null {
    if (value === null) {
      claim?.dispose();
      return null;
    }
    if (claim === null) return slot.claim(this.ctx.root, value);
    claim.set(value);
    return claim;
  }

  /**
   * Loads again the images among `assetIds`, which the asset cache has
   * forgotten — their file or their settings changed —, as a change of image
   * does: each slot keeps the one it shows until the new one has landed.
   *
   * Here rather than with the components naming one: the sky is none, and
   * nothing else would ask for it before its scene is opened again. One that
   * could not be read is no map, and is asked again too.
   */
  reloaded(assetIds: ReadonlySet<AssetId>): void {
    for (const map of this.maps) if (assetIds.has(map.assetId)) map.forgotten = true;
    if (this.applied !== null) this.apply(this.applied);
  }

  /**
   * Puts the analytic sky on the scene, or takes it off.
   *
   * Built on first use rather than with the binder: a `SkyMesh` compiles a
   * fair-sized node program, and most scenes are lit by a photograph or by
   * nothing at all.
   *
   * @returns Whether the scene is showing one.
   */
  private syncSky(environment: EnvironmentDef): boolean {
    if (environment.backgroundMode !== 'sky') {
      // Detached, not freed: switching modes back and forth is something an
      // author does while deciding, and rebuilding the mesh each time would
      // recompile its node program. `dispose` is what actually lets it go.
      this.sky?.detach();
      return false;
    }

    const sky = (this.sky ??= new ProceduralSky());
    sky.attach(this.ctx.scene, environment.sky, environment.backgroundIntensity);
    return true;
  }

  /** The light this sky casts, captured once per change of its settings. */
  private skyRadiance(environment: EnvironmentDef): Texture | null {
    const { renderer } = this.ctx;
    if (renderer === null || this.sky === null) return null;
    return this.sky.radiance(environment.sky, renderer);
  }

  /**
   * The scene's fog, written into the instance the mode already uses.
   *
   * One instance per mode rather than one shared: switching between linear and
   * exponential is a different shader either way, so that rebuild is earned —
   * and keeping both means switching back does not allocate either.
   */
  private fogFor(environment: EnvironmentDef): Fog | FogExp2 | null {
    if (!environment.fogEnabled) return null;

    if (environment.fogMode === 'exponential') {
      const fog = (this.exponentialFog ??= new FogExp2(0x000000));
      fog.color.set(environment.fogColor);
      fog.density = environment.fogDensity;
      return fog;
    }

    const fog = (this.linearFog ??= new Fog(0x000000));
    fog.color.set(environment.fogColor);
    fog.near = environment.fogNear;
    fog.far = environment.fogFar;
    return fog;
  }

  /**
   * Has a slot show the image `assetId` names: at once when it is there, else
   * once it lands, the one the slot shows staying up until then.
   *
   * Two things here that a plain load would not do.
   *
   * It is keyed by **asset**, not by slot, so a scene using one image as both
   * its sky and its light holds one texture rather than two. three caches the
   * prefiltered radiance map against the texture object
   * (`nodes/pmrem/PMREMNode.js`), so two clones of one image is two full cubemap
   * bakes and two render targets for the same sky — and using one image for
   * both is the common case, not an edge one.
   *
   * And **nothing is handed over until its pixels have landed.** Not as a
   * nicety — a half-shown sky would only be ugly — but because an equirectangular
   * texture that is not ready poisons itself permanently.
   *
   * `holdTexture` gives a texture at once and its pixels later, and until then
   * a `DataTexture`, which an HDR sky is, holds an image of 1×1. three tests
   * readiness with `image.height > 0` — `CubeMapNode` before converting an
   * equirect to a cubemap for the background, `PMREMNode` before prefiltering
   * one for the lighting — so 1×1 reads as **ready**. Each of them then builds
   * from a one-pixel image and caches the result against the texture object: a
   * black cubemap and a degenerate radiance map. The real pixels arrive a
   * moment later, `needsUpdate` fires, and neither cache is keyed on anything
   * that moved, so both stay black for the life of the texture.
   *
   * Waiting means the background falls back to its colour for as long as the
   * file takes to parse, and the sky then appears at full quality. It is also
   * why the slot is only released once the replacement is up: switching images
   * must not flash the clear colour.
   */
  private want(slot: ImageSlot, assetId: AssetId | null): void {
    if (assetId === null) {
      this.pending.delete(slot);
      this.releaseSlot(slot);
      return;
    }

    const map = this.mapOf(assetId) ?? this.load(assetId);
    // An id the resolver does not know — a scene naming a deleted file. Leave
    // whatever is up rather than blanking the sky over a reference that a
    // re-import will fix.
    if (map === null) return;

    const isShown = map === this.shown.get(slot);
    if (!isShown && !map.hold.landed) {
      this.defer(slot, map);
      return;
    }

    this.pending.delete(slot);
    if (!isShown) this.fill(slot, map);
  }

  /** The image an asset is drawn from, or `null` when it is still to load. */
  private mapOf(assetId: AssetId): EnvironmentMap | null {
    for (const map of this.maps) if (map.assetId === assetId && !map.forgotten) return map;
    return null;
  }

  /**
   * Starts a load and registers the image, with no slot showing it yet.
   *
   * Mapped as a reflection probe rather than a flat image: an equirectangular
   * texture assigned without it is drawn as a rectangle across the screen,
   * which looks like a broken background rather than like a sky.
   */
  private load(assetId: AssetId): EnvironmentMap | null {
    const hold = holdTexture(this.ctx.assets, assetId);
    if (hold === null) return null;

    const { texture } = hold;
    texture.mapping = EquirectangularReflectionMapping;
    // A file that stores light holds it linear, and comes as data; a PNG or a
    // JPEG holds sRGB pixels, and renders visibly washed out unless it is said so.
    texture.colorSpace = texture instanceof DataTexture ? LinearSRGBColorSpace : SRGBColorSpace;

    const map: EnvironmentMap = { assetId, hold, forgotten: false, users: 0 };
    this.maps.add(map);
    return map;
  }

  /** Moves a slot onto an image, letting go of whatever it was showing. */
  private fill(slot: ImageSlot, map: EnvironmentMap): void {
    this.releaseSlot(slot);
    map.users += 1;
    this.shown.set(slot, map);
  }

  /**
   * Swaps a slot onto its pending image once that image has decoded. One that
   * could not be read takes nothing down: what is up stays up, and the next
   * change of the environment asks for it again.
   */
  private defer(slot: ImageSlot, map: EnvironmentMap): void {
    if (this.pending.get(slot) === map) return;
    this.pending.set(slot, map);

    void map.hold.ready.then(() => {
      const wanted = this.pending.get(slot) === map;
      if (wanted) this.pending.delete(slot);
      // Superseded while it decoded, or never there: it goes back out if
      // nothing else took it.
      if (!wanted || !map.hold.landed) {
        this.dropUnclaimed(map);
        return;
      }
      this.fill(slot, map);
      if (this.applied !== null) this.show(this.applied);
    });
  }

  /**
   * Lets a slot go of what it is showing.
   *
   * Retired rather than disposed, like everything else the binder lets go of:
   * the frame in flight may still be sampling this sky.
   */
  private releaseSlot(slot: ImageSlot): void {
    const map = this.shown.get(slot);
    if (map === undefined) return;
    this.shown.delete(slot);
    map.users -= 1;
    this.dropUnclaimed(map);
  }

  /** Frees an image no slot is showing and none is still waiting for, once. */
  private dropUnclaimed(map: EnvironmentMap): void {
    if (map.users > 0) return;
    for (const pending of this.pending.values()) {
      if (pending === map) return;
    }

    if (this.maps.delete(map)) this.ctx.arena.retire(map.hold);
  }

  /** Every image both slots hold, one still waiting on a decode included, its claims and the sky. */
  dispose(): void {
    for (const claim of [this.background, this.light, this.fog]) claim?.dispose();
    this.pending.clear();
    this.shown.clear();
    for (const map of this.maps) this.ctx.arena.retire(map.hold);
    this.maps.clear();
    this.applied = null;
    this.sky?.dispose();
    this.sky = null;
    this.skySun?.dispose();
    this.skySun = null;
  }
}

export const environment = defineDrawing({
  id: fixedId('drawing', 'environment'),
  order: 20,
  create: (ctx) => new EnvironmentBinder(ctx),
});
