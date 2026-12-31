import { isEntityId, type Vec3 } from '@three-studio/core';
import { ENTITY_ID_KEY, SceneBinder } from '@three-studio/runtime';
import { Matrix4, Mesh, Vector3, type BufferGeometry, type Object3D } from 'three/webgpu';

/*
 * An entity's own geometry, gathered from three's objects: what a mesh
 * collider is built from, before the solver can see it.
 */

/**
 * The meshes an entity draws itself: its container's, without those of its
 * child entities, whose containers hang from it.
 *
 * A mesh is the entity's when the id it resolves to is the container's, the
 * rule picking maps a hit back by: every mesh a system builds, and every node
 * of a loaded model, carries its entity's id. Gathered from the whole subtree,
 * a parent's mesh Collider took in its children's meshes: a child with a
 * Collider of its own collided twice, and one with a body of its own was welded
 * into its parent's shape as well.
 *
 * The walk stops at a child's container rather than visiting what lies below
 * it: the editor's collider outline asks on every frame, and a child's subtree
 * is all someone else's.
 */
function ownMeshes(container: Object3D): Mesh[] {
  const entityId = SceneBinder.resolveEntityId(container);
  const meshes: Mesh[] = [];
  const visit = (object: Object3D): void => {
    if (object instanceof Mesh) meshes.push(object);
    for (const child of object.children) {
      const owner: unknown = child.userData[ENTITY_ID_KEY];
      if (isEntityId(owner) && owner !== entityId) continue;
      visit(child);
    }
  };
  visit(container);
  return meshes;
}

/** The geometry of each mesh an entity draws itself: what a mesh collider is built from. */
export function ownGeometries(container: Object3D): BufferGeometry[] {
  return ownMeshes(container).map(({ geometry }) => geometry);
}

/**
 * Whether two lists hold the same geometries, in the same order: whether an
 * entity still draws what a mesh collider was built from, or its outline drawn.
 * By geometry and not by mesh, since a primitive given another size keeps its
 * mesh; a model loaded again brings both.
 */
export function sameGeometries(a: readonly BufferGeometry[], b: readonly BufferGeometry[]): boolean {
  return a.length === b.length && a.every((geometry, i) => geometry === b[i]);
}

/**
 * Flattens an entity's own meshes into one vertex soup, in the entity's local
 * space, each vertex times `scale`.
 *
 * This part gives it for the editor's collider outline and *Fit to Mesh*: the
 * vertices a collider is built from, gathered once.
 */
export function collectVertices(
  object: Object3D,
  scale: Vec3,
): { positions: Float32Array; indices: Uint32Array } | null {
  const positions: number[] = [];
  const indices: number[] = [];
  let vertexOffset = 0;
  let found = false;

  object.updateWorldMatrix(true, true);
  _parentInverse.copy(object.matrixWorld).invert();
  const [sx, sy, sz] = scale;

  for (const child of ownMeshes(object)) {
    const attribute = child.geometry.getAttribute('position');
    if (!attribute) continue;
    found = true;

    _localMatrix.multiplyMatrices(_parentInverse, child.matrixWorld);

    for (let i = 0; i < attribute.count; i++) {
      _vertex.fromBufferAttribute(attribute, i).applyMatrix4(_localMatrix);
      positions.push(_vertex.x * sx, _vertex.y * sy, _vertex.z * sz);
    }

    const index = child.geometry.getIndex();
    if (index) {
      for (let i = 0; i < index.count; i++) indices.push(index.getX(i) + vertexOffset);
    } else {
      for (let i = 0; i < attribute.count; i++) indices.push(i + vertexOffset);
    }
    vertexOffset += attribute.count;
  }

  if (!found) return null;
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

const _parentInverse = new Matrix4();
const _localMatrix = new Matrix4();
const _vertex = new Vector3();
