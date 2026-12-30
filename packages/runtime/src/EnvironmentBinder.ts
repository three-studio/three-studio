import { fixedId, skySunDirection, type AssetId, type Disposable, type EnvironmentDef, type SceneDoc } from '@three-studio/core';
import { Color, Fog, FogExp2 } from 'three/webgpu';
import { defineDrawing, type Drawing } from './drawings';
import { ImageDome, ProceduralDome } from './environment/dome';
import { EquirectImage } from './environment/equirectImage';
import { capturesOf, colourLight, imageLight, ProceduralLight, Radiance, type LightSource } from './environment/radiance';
import type { SystemContext } from './systems/ComponentSystem';
import type { Backdrop, EnvironmentLight, ImageLight, SceneSlot, SlotClaim } from './world/slots';
import { sunOf } from './world/sun';

/**
 * The background, the image-based lighting, the analytic sky and the fog of the
 * world's document, which are no entity's: claimed for the active scene, whose
 * environment the document's is.
 */
export class EnvironmentBinder implements Drawing {
  /** What it claims: the background from the first document on, the light and the fog while the document has one. */
  private background: SlotClaim<Backdrop> | null = null;
  private light: SlotClaim<EnvironmentLight> | null = null;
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

  /** The environment last applied: what an image that lands later is shown with. */
  private applied: EnvironmentDef | null = null;
  private readonly behind: EquirectImage;
  private readonly lighting: EquirectImage;
  /** The light cast by what is behind the scene, and the one of an image that lights it alone. */
  private readonly behindLight: Radiance;
  private readonly ownLight: Radiance;

  /*
   * Each made at the first scene that asks for one, and kept once it asks for
   * another: they compile fair-sized node programs, and switching back and forth
   * is something an author does while deciding. A colour and a fog are written in
   * place for the same reason, three building every material again for another.
   */
  private image: ImageDome | null = null;
  private sky: ProceduralDome | null = null;
  private skyLight: ProceduralLight | null = null;
  private readonly backgroundColor = new Color();
  private linearFog: Fog | null = null;
  private exponentialFog: FogExp2 | null = null;

  constructor(private readonly ctx: SystemContext) {
    const landed = () => this.landed();
    this.behind = new EquirectImage(ctx, landed);
    this.lighting = new EquirectImage(ctx, landed);
    this.behindLight = new Radiance(ctx);
    this.ownLight = new Radiance(ctx);
  }

  private landed(): void {
    if (this.applied !== null) this.show(this.applied);
  }

  private apply(environment: EnvironmentDef): void {
    this.applied = environment;
    this.behind.name(environment.backgroundMode === 'texture' ? environment.backgroundTexture : null);
    this.lighting.name(environment.environmentMode === 'texture' ? environment.environmentTexture : null);
    this.show(environment);
  }

  /** Claims the scene's slots for what is there now: at each change, and as an image lands. */
  private show(environment: EnvironmentDef): void {
    const { slots } = this.ctx;
    const { rotation, environmentMode } = environment;
    this.background = this.put(slots.background, this.background, this.backdropOf(environment));
    const image = this.lighting.texture;
    const from = environmentMode === 'background' ? environmentMode : () => image && this.lit(this.ownLight, imageLight(image, false), rotation);
    const light = environmentMode === 'none' ? null : { from, intensity: environment.environmentIntensity };
    this.light = this.put(slots.environment, this.light, light);
    this.fog = this.put(slots.fog, this.fog, this.fogFor(environment));
  }

  /**
   * One angle turns an image and the light it casts, because a sky facing one way
   * and reflections facing another is a bug that reads as a lighting mistake. The
   * analytic sky is turned by its own `azimuth`, which moves the sun with it.
   */
  private backdropOf(environment: EnvironmentDef): Backdrop {
    const { backgroundBlur: blur, backgroundIntensity: intensity, rotation, sky } = environment;
    const casts = (source: LightSource, turned = 0) => ({ casts: () => this.lit(this.behindLight, source, turned) });

    if (environment.backgroundMode === 'sky') {
      const dome = (this.sky ??= new ProceduralDome());
      dome.show(sky, intensity);
      return { shown: dome.mesh, casts: () => this.lit(this.behindLight, (this.skyLight ??= new ProceduralLight()).of(sky), 0) };
    }
    const image = this.behind.texture;
    if (image !== null) {
      const dome = (this.image ??= new ImageDome());
      const source = imageLight(image, true);
      dome.show(image, blur > 0 ? this.behindLight.of(source) : null, { blur, intensity, rotation });
      return { shown: dome.mesh, ...casts(source, rotation) };
    }
    return { shown: this.backgroundColor.set(environment.background), ...casts(colourLight(environment.background)) };
  }

  private lit(radiance: Radiance, source: LightSource, rotation: number): ImageLight | null {
    const image = radiance.of(source);
    return image && { image, rotation };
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

  /** Here rather than with the components naming one: a sky is none, and nothing else would ask for its image again. */
  reloaded(assetIds: ReadonlySet<AssetId>): void {
    this.behind.reloaded(assetIds);
    this.lighting.reloaded(assetIds);
    this.landed();
  }

  renderPrep(): void {
    if (this.ctx.renderer !== null) capturesOf(this.ctx.renderer).refresh();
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

  dispose(): void {
    for (const claim of [this.background, this.light, this.fog, this.skySun]) claim?.dispose();
    this.behind.dispose();
    this.lighting.dispose();
    // After the frame in flight, which may still be reading them: a buffer freed under it is a crash, not a dropped frame.
    for (const held of [this.behindLight, this.ownLight, this.image, this.sky, this.skyLight]) {
      if (held !== null) this.ctx.arena.retire(held);
    }
    this.applied = null;
    this.skySun = null;
  }
}

export const environment = defineDrawing({
  id: fixedId('drawing', 'environment'),
  order: 20,
  create: (ctx) => new EnvironmentBinder(ctx),
});
