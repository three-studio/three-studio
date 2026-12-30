import type { EntityId } from '@three-studio/core';
import type { FogComponent } from '@three-studio/environment/core';
import { ComponentSystem, defineSystem, type SlotClaim, type SystemContext, type SystemHandle } from '@three-studio/runtime';
import { Fog, FogExp2, Object3D } from 'three/webgpu';

interface FogHandle extends SystemHandle {
  readonly fog: Fog | FogExp2;
  readonly claim: SlotClaim<Fog | FogExp2>;
}

class FogSystem extends ComponentSystem<FogComponent, FogHandle> {
  mount(_entityId: EntityId, component: FogComponent, ctx: SystemContext): FogHandle {
    // What hangs from the entity: it says in which scene the fog is, where in its Hierarchy, and whether it is shown.
    const at = new Object3D();
    const fog = fogOf(component);
    return { objects: [at], fog, claim: ctx.slots.fog.claim(at, fog) };
  }

  patch(handle: FogHandle, _previous: FogComponent, next: FogComponent): FogHandle {
    const fog = fogOf(next, handle.fog);
    if (fog === handle.fog) return handle;
    handle.claim.set(fog);
    return { ...handle, fog };
  }

  unmount({ claim }: FogHandle): void {
    claim.dispose();
  }
}

/** The fog a component describes, written into `kept` where it is of the same falloff: three builds every material again for another. */
function fogOf({ color, falloff }: FogComponent, kept?: Fog | FogExp2): Fog | FogExp2 {
  if (falloff.kind === 'exponential') {
    const fog = kept instanceof FogExp2 ? kept : new FogExp2(0);
    fog.color.set(color);
    fog.density = falloff.density;
    return fog;
  }
  const fog = kept instanceof Fog ? kept : new Fog(0);
  fog.color.set(color);
  fog.near = falloff.near;
  fog.far = falloff.far;
  return fog;
}

export const fogSystem = defineSystem('fog', () => new FogSystem());
