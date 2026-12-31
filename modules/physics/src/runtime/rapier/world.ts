import type { Vec3Like } from '@three-studio/runtime';
import RAPIER from '@dimforge/rapier3d-compat';

/**
 * Rapier's world, which the classes of this folder are made in. In a file of its
 * own, which `Solver` and they all import, so that none imports another back.
 */
export class RapierWorld {
  readonly #world: RAPIER.World;

  constructor(gravity: Readonly<Vec3Like>, fixedStep: number) {
    this.#world = new RAPIER.World(gravity);
    this.#world.timestep = fixedStep;
  }

  /** Rapier's own, for this folder's classes alone. */
  static rapierOf(world: RapierWorld): RAPIER.World {
    return world.#world;
  }
}
