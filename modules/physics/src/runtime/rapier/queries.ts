import type { Vec3Like } from '@three-studio/runtime';
import RAPIER from '@dimforge/rapier3d-compat';
import type { ColliderOwner } from '../types';
import { SolverBody } from './body';
import type { SolverCollider } from './collider';

/** What a query sees. */
export interface QueryScope {
  /** Left out whole, with every collider it carries. */
  readonly exclude: SolverBody | null;
  /** Sensors too. */
  readonly sensors: boolean;
  /** The colliders on these layers alone, by their ids; on any when it asks for none. */
  readonly layers: readonly string[] | undefined;
  /** Whether what a collider was built from is still there for whoever asks. */
  readonly sees: (owner: ColliderOwner) => boolean;
}

/** What a ray or a shape met first, in world space. */
export interface QueryHit {
  readonly owner: ColliderOwner;
  readonly point: Vec3Like;
  readonly normal: Vec3Like;
  /** In metres. */
  readonly distance: number;
}

/** What a query sees, as the arguments every Rapier query ends with. */
type Filter = [
  flags: RAPIER.QueryFilterFlags | undefined,
  groups: undefined,
  excludeCollider: undefined,
  excludeBody: RAPIER.RigidBody | undefined,
  predicate: (collider: RAPIER.Collider) => boolean,
];

/**
 * A scope as Rapier takes it: the colliders on the layers of `bits`, all with
 * none, but what `startsIn` says the query starts in.
 *
 * Only colliders in `held`, so that a hit can name whose it is: one missing
 * from the table is passed over, and the next one found.
 *
 * A ray or a cast passes out of what it starts in, as Unity's and Godot's do:
 * it reports what it runs into, where an overlap says what is there. Rapier's
 * ray met the box it started inside at 0, facing nowhere, and a ray along the
 * ground's top face the ground, at 0; with what holds the origin left out, each
 * went on to the wall ahead.
 *
 * Rapier leaves out every collider of the body it is handed, so a compound
 * caller is left out whole.
 */
export function filterOf(
  scope: QueryScope,
  bits: number | undefined,
  held: ReadonlyMap<number, SolverCollider>,
  startsIn: (collider: RAPIER.Collider) => boolean,
): Filter {
  return [
    scope.sensors ? undefined : RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
    // No groups. Rapier tests a query's both ways, as between two colliders,
    // and hid a collider whose layer touches nothing from every query
    // whatever it asked for; so the predicate reads the collider's own bit.
    undefined,
    undefined,
    (scope.exclude && SolverBody.rapierOf(scope.exclude)) ?? undefined,
    (collider) => {
      const owner = held.get(collider.handle)?.owner;
      return (
        owner !== undefined &&
        scope.sees(owner) &&
        (bits === undefined || ((collider.collisionGroups() >>> 16) & bits) !== 0) &&
        !startsIn(collider)
      );
    },
  ];
}
