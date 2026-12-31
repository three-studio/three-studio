import { isEntityId, type EntityId } from '@three-studio/core';
import type { Object3D } from 'three/webgpu';

/**
 * Set on every object a system creates, and on every child of a loaded model,
 * so picking can map a hit back to the document.
 *
 * In a module of its own because both ends need it and neither may import the
 * other: the systems write it, and `SceneBinder` — which imports the systems —
 * re-exports it for the editor's picker.
 *
 * An object that reaches the scene without it is silently unclickable, which is
 * the kind of failure that looks like a broken gizmo rather than a missing line.
 */
export const ENTITY_ID_KEY = 'studioEntityId';

/**
 * Walks up from a hit object to the entity that owns it.
 *
 * A raycast lands on a mesh, a model's child, or a batch's member; only the
 * chain above it says which entity that is.
 *
 * What `userData` holds is whatever was put there, so it is read as an id and
 * not trusted to be one: an object carrying anything else is passed over, and
 * the walk goes on to its parent, as it does for an object carrying nothing.
 */
export function resolveEntityId(object: Object3D | null): EntityId | undefined {
  let current: Object3D | null = object;
  while (current) {
    const id: unknown = current.userData[ENTITY_ID_KEY];
    if (isEntityId(id)) return id;
    current = current.parent;
  }
  return undefined;
}

/**
 * Whether the author wants this object drawn — which is a different question
 * from whether its own `visible` flag is set.
 *
 * A mesh's own flag is what draws it to change: joining a batch hides it,
 * because the batch draws it instead. Asking about it here is a loop — the
 * batch hides its members, the next regroup sees them hidden and drops the
 * group, disposing the batch, which unhides them, and the one after that builds
 * it again. That ran twice a frame while a slider was dragged, and freeing GPU
 * buffers under a frame still being encoded is what surfaced as
 * `setIndexBuffer: parameter 1 is not of type GPUBuffer`.
 *
 * The entity's own visibility lives on the container above it, so the walk
 * starts there. Three does not inherit `visible` into `matrixWorld`, so a mesh
 * under a hidden parent still reports one — the question has to be asked all
 * the way up rather than one level.
 */
export function isVisibleInHierarchy(object: Object3D): boolean {
  let current: Object3D | null = object.parent;
  while (current) {
    if (!current.visible) return false;
    current = current.parent;
  }
  return true;
}
