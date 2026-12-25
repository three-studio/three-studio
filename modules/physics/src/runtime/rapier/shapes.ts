import type { BuiltShape, MeshBuild } from '@three-studio/physics/core';
import RAPIER from '@dimforge/rapier3d-compat';
import { MeshCache } from '../MeshCache';

/*
 * Shapes as Rapier builds them: the primitives, and a mesh in one of the ways a
 * mesh collider can be built, each falling back to a simpler one.
 */

/** A mesh as triangles: x, y, z triples, and three indices into them for each. */
export interface MeshVertices {
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
}

/** A shape with no mesh behind it: most colliders', and every query's. */
export type PrimitiveShape = Exclude<BuiltShape, { kind: 'mesh' }>;

/** A shape as Rapier takes it, a mesh's from its vertices, which nothing else asks for. */
export function describeShape(shape: BuiltShape, vertices: () => MeshVertices | null): RAPIER.ColliderDesc {
  return shape.kind === 'mesh' ? describeMesh(shape.build, vertices()) : describePrimitive(shape);
}

/** A shape with no mesh behind it, as Rapier builds it: a collider's, and a query's. */
export function describePrimitive(shape: PrimitiveShape): RAPIER.ColliderDesc {
  switch (shape.kind) {
    case 'box':
      return shape.rounding > 0
        ? RAPIER.ColliderDesc.roundCuboid(...shape.halfExtents, shape.rounding)
        : RAPIER.ColliderDesc.cuboid(...shape.halfExtents);
    case 'sphere':
      return RAPIER.ColliderDesc.ball(shape.radius);
    case 'capsule':
      return RAPIER.ColliderDesc.capsule(shape.halfHeight, shape.radius);
    case 'cylinder':
      return shape.rounding > 0
        ? RAPIER.ColliderDesc.roundCylinder(shape.halfHeight, shape.radius, shape.rounding)
        : RAPIER.ColliderDesc.cylinder(shape.halfHeight, shape.radius);
    case 'cone':
      return shape.rounding > 0
        ? RAPIER.ColliderDesc.roundCone(shape.halfHeight, shape.radius, shape.rounding)
        : RAPIER.ColliderDesc.cone(shape.halfHeight, shape.radius);
  }
}

/**
 * What stands where nothing can be built: a box 2 cm across, which a player
 * walks straight past, and which the world warns about when the entity has no
 * geometry at all.
 */
function tinyBox(): RAPIER.ColliderDesc {
  return RAPIER.ColliderDesc.cuboid(0.01, 0.01, 0.01);
}

/**
 * How finely V-HACD voxelises a mesh it cuts into convex parts: how faithfully a
 * mesh is approximated, not a gameplay number. Rapier's default of 64 took
 * 238 ms on a torus and 5.4 s on a sphere of 100 000 vertices; 32 took 60 ms and
 * 1.1 s, and the torus kept its hole. A hole narrower than about a thirty-second
 * of the mesh closes.
 */
const PARTS_RESOLUTION = 32;

/**
 * Each mesh's convex parts, or `null` where it decomposed to nothing, for as
 * long as the page lives: the editor's window, a device's player or an exported
 * game. A second Play reuses what the first computed. The parts are Rapier's
 * own description of a shape, not a body of any world, so one world's disposal
 * leaves them whole and another builds from them as the first did.
 *
 * By the page's global object, so that the module holds no cache of its own.
 */
const caches = new WeakMap<object, MeshCache<RAPIER.Shape | null>>();

function pageParts(): MeshCache<RAPIER.Shape | null> {
  const found = caches.get(globalThis);
  if (found !== undefined) return found;
  const made = new MeshCache<RAPIER.Shape | null>();
  caches.set(globalThis, made);
  return made;
}

function describeMesh(build: MeshBuild, vertices: MeshVertices | null): RAPIER.ColliderDesc {
  if (!vertices) return tinyBox();
  const { positions, indices } = vertices;
  switch (build) {
    case 'triangles':
      return RAPIER.ColliderDesc.trimesh(
        positions,
        indices,
        // Without this, a character catches on the shared edge between two
        // coplanar triangles — which is every seam in every imported piece of
        // level geometry. It cost half the strafing speed on a floor made of
        // two triangles, and only in the directions that crossed the diagonal.
        RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES,
      );
    case 'hull':
      return hullOf(positions);
    case 'parts': {
      const parts = pageParts().get(positions, indices, () => {
        const resolution = PARTS_RESOLUTION;
        return RAPIER.ColliderDesc.convexDecomposition(positions, indices, { resolution })?.shape ?? null;
      });
      // A mesh that decomposes to nothing is its hull.
      return parts ? new RAPIER.ColliderDesc(parts) : hullOf(positions);
    }
  }
}

function hullOf(positions: Float32Array): RAPIER.ColliderDesc {
  // Rapier hulls even a flat mesh; a soup it cannot hull gives nothing.
  return RAPIER.ColliderDesc.convexHull(positions) ?? tinyBox();
}
