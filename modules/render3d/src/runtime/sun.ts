import type { Disposable, EntityId } from '@three-studio/core';
import type { SystemContext } from '@three-studio/runtime';
import type { Color, Vector3 } from 'three/webgpu';

/** What answers for a sun: a light, or the sky. */
export interface SunSource {
  /**
   * Writes where it is now, as a unit vector from what it lights towards it, and
   * its colour; `false`, with nothing written, when it has none, as a sky that is
   * an image.
   */
  read(direction: Vector3, color: Color): boolean;
}

/**
 * Where a surface that shades itself takes its light from: a light entity's,
 * or the scene's sky for `null`.
 *
 * Provided by what knows each — a light as it mounts, a sky while it is drawn —
 * and read by what shades itself as it is drawn: neither knows the other, and
 * what moves is followed.
 */
export class SunService {
  private readonly lights = new Map<EntityId, SunSource>();
  private sky: SunSource | null = null;

  /** Reads the sun of `light`, or the sky's for `null`; `false`, with nothing written, when nothing provides it. */
  read(light: EntityId | null, direction: Vector3, color: Color): boolean {
    const source = light === null ? this.sky : this.lights.get(light);
    return source?.read(direction, color) ?? false;
  }

  /** Answers for `light`, or for the sky with `null`, until the result is disposed. */
  provide(light: EntityId | null, source: SunSource): Disposable {
    if (light === null) this.sky = source;
    else this.lights.set(light, source);
    let provided = true;
    return {
      dispose: () => {
        if (!provided) return;
        provided = false;
        if (light === null) {
          if (this.sky === source) this.sky = null;
        } else if (this.lights.get(light) === source) {
          this.lights.delete(light);
        }
      },
    };
  }
}

const made = new WeakMap<SystemContext, SunService>();

/** The suns of a world, made for the first that provides one or asks. */
export function sunOf(ctx: SystemContext): SunService {
  const known = made.get(ctx);
  if (known !== undefined) return known;
  const sun = new SunService();
  made.set(ctx, sun);
  return sun;
}
