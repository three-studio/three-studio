import type { EntityId } from '@three-studio/core';
import type { EnvironmentLightComponent } from '@three-studio/environment/core';
import {
  ComponentSystem,
  defineSystem,
  type EnvironmentLight,
  type SlotClaim,
  type SystemContext,
  type SystemHandle,
} from '@three-studio/runtime';
import { Object3D } from 'three/webgpu';
import { EquirectImage } from '../equirectImage';
import { imageLight, Radiance } from '../radiance';

/** A light all around, which claims to be its scene's. */
class MountedLight implements SystemHandle {
  /** What hangs from the entity: it says in which scene the light is, where in its Hierarchy, and whether it is shown. */
  readonly objects = [new Object3D()] as const;
  private readonly claim: SlotClaim<EnvironmentLight>;
  private readonly image: EquirectImage;
  /** That of an image of its own: a sky's is the sky's to hold. */
  private readonly light: Radiance;

  constructor(
    private component: EnvironmentLightComponent,
    ctx: SystemContext,
  ) {
    this.image = new EquirectImage(ctx, () => this.show());
    this.light = new Radiance(ctx);
    this.name();
    this.claim = ctx.slots.environment.claim(this.objects[0], this.lighting(), (drawn) => {
      if (!drawn) this.light.dispose();
    });
  }

  become(component: EnvironmentLightComponent): void {
    this.component = component;
    this.name();
    this.show();
  }

  /** Asks again for an image the asset cache has forgotten, lit by the one that is up until it lands. */
  reload(): void {
    this.image.load();
    this.show();
  }

  private name(): void {
    const { source } = this.component;
    this.image.name(source.kind === 'image' ? source.assetId : null);
    if (this.image.texture === null) this.light.dispose();
  }

  private show(): void {
    this.claim.set(this.lighting());
  }

  private lighting(): EnvironmentLight {
    const { intensity, source } = this.component;
    if (source.kind === 'sky') return { from: 'background', intensity };
    const image = this.image.texture;
    return { from: () => image && this.light.cast(imageLight(image, false), source.rotation), intensity };
  }

  dispose(): void {
    this.claim.dispose();
    this.image.dispose();
    this.light.dispose();
  }
}

class EnvironmentLightSystem extends ComponentSystem<EnvironmentLightComponent, MountedLight> {
  mount(_entityId: EntityId, component: EnvironmentLightComponent, ctx: SystemContext): MountedLight {
    return new MountedLight(component, ctx);
  }

  patch(light: MountedLight, _previous: EnvironmentLightComponent, next: EnvironmentLightComponent): MountedLight {
    light.become(next);
    return light;
  }

  override reload(light: MountedLight): void {
    light.reload();
  }

  unmount(light: MountedLight): void {
    light.dispose();
  }
}

export const environmentLightSystem = defineSystem('environmentLight', () => new EnvironmentLightSystem());
