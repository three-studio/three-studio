import type { Disposable, EntityId } from '@three-studio/core';
import type { SkyComponent, SkySource } from '@three-studio/environment/core';
import { sunOf, type SunSource } from '@three-studio/render3d/runtime';
import {
  ComponentSystem,
  defineSystem,
  type Backdrop,
  type SlotClaim,
  type SystemContext,
  type SystemHandle,
} from '@three-studio/runtime';
import { Color, Object3D, type Vector3 } from 'three/webgpu';
import { aimAtSun, ImageDome, ProceduralDome } from '../dome';
import { EquirectImage } from '../equirectImage';
import { colourLight, imageLight, ProceduralLight, Radiance } from '../radiance';

/** A sky, which claims to be what is behind its scene, and answers for the sun while it is. */
class MountedSky implements SystemHandle, SunSource {
  /** What hangs from the entity: it says in which scene the sky is, where in its Hierarchy, and whether it is shown. */
  readonly objects = [new Object3D()] as const;
  private readonly claim: SlotClaim<Backdrop>;
  private sun: Disposable | null = null;
  private readonly image: EquirectImage;
  private readonly light: Radiance;

  /*
   * Each made at the first need, and kept once another source is chosen: they
   * compile fair-sized node programs, and going back and forth is what an author
   * does while deciding. The colour is written in place for the same reason,
   * three building every material again for another.
   */
  private imageDome: ImageDome | null = null;
  private proceduralDome: ProceduralDome | null = null;
  private proceduralLight: ProceduralLight | null = null;
  private readonly color = new Color();

  constructor(
    private source: SkySource,
    private readonly ctx: SystemContext,
  ) {
    this.image = new EquirectImage(ctx, () => this.show());
    this.light = new Radiance(ctx);
    this.name();
    this.claim = ctx.slots.background.claim(this.objects[0], this.backdrop(), (drawn) => this.follow(drawn));
  }

  become(source: SkySource): void {
    // Asked for again at once by whatever takes it: a colour's own light is no reason to keep an image's.
    if (source.kind !== this.source.kind) this.light.dispose();
    this.source = source;
    this.name();
    this.show();
  }

  /** Asks again for an image the asset cache has forgotten, the one that is up staying there until it lands. */
  reload(): void {
    this.image.load();
    this.show();
  }

  private name(): void {
    this.image.name(this.source.kind === 'image' ? this.source.assetId : null);
  }

  private show(): void {
    this.claim.set(this.backdrop());
  }

  private backdrop(): Backdrop {
    const { light, source } = this;
    switch (source.kind) {
      case 'color':
        return { shown: this.color.set(source.color), casts: () => light.cast(colourLight(source.color), 0) };
      case 'image': {
        const image = this.image.texture;
        if (image === null) return { shown: null };
        const own = imageLight(image, true);
        return {
          shown: () => {
            const dome = (this.imageDome ??= new ImageDome());
            dome.show(image, source.blur > 0 ? light.of(own) : null, source);
            return dome.mesh;
          },
          casts: () => light.cast(own, source.rotation),
        };
      }
      case 'procedural':
        return {
          shown: () => {
            const dome = (this.proceduralDome ??= new ProceduralDome());
            dome.show(source);
            return dome.mesh;
          },
          // Turned by its own azimuth, which moves the sun with it.
          casts: () => light.cast((this.proceduralLight ??= new ProceduralLight()).of(source), 0),
        };
    }
  }

  private follow(drawn: boolean): void {
    this.sun?.dispose();
    this.sun = drawn ? sunOf(this.ctx).provide(null, this) : null;
    if (!drawn) this.light.dispose();
  }

  read(direction: Vector3, color: Color): boolean {
    if (this.source.kind !== 'procedural') return false;
    aimAtSun(direction, this.source);
    // As its disc is.
    color.setHex(0xffffff);
    return true;
  }

  dispose(): void {
    this.claim.dispose();
    this.image.dispose();
    this.light.dispose();
    // After the frame in flight, which may still be reading them: a buffer freed under it is a crash, not a dropped frame.
    for (const held of [this.imageDome, this.proceduralDome, this.proceduralLight]) if (held !== null) this.ctx.arena.retire(held);
  }
}

class SkySystem extends ComponentSystem<SkyComponent, MountedSky> {
  mount(_entityId: EntityId, { source }: SkyComponent, ctx: SystemContext): MountedSky {
    return new MountedSky(source, ctx);
  }

  patch(sky: MountedSky, _previous: SkyComponent, { source }: SkyComponent): MountedSky {
    sky.become(source);
    return sky;
  }

  override reload(sky: MountedSky): void {
    sky.reload();
  }

  unmount(sky: MountedSky): void {
    sky.dispose();
  }
}

export const skySystem = defineSystem('sky', () => new SkySystem());
