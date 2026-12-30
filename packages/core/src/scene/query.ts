import type { EntityId } from '../ids';
import { entitiesWith } from './components';
import type { ComponentTypeId, SceneDoc } from './schema';

/*
 * `findComponent` was here, taking an `EntityDoc`. It lives in `components.ts`
 * now and takes the document and an entity id, because an entity no longer
 * holds its components.
 */

/*
 * `hierarchyOrder`, below, looks like the one traversal every walk should use,
 * and fits none of the others: `buildRows` descends conditionally and over
 * children *derived* from prefab expansion rather than the ones in the document,
 * `collectDescendants` starts from an id instead of the roots, `expandedChildren`
 * builds an index. Fitting all three would mean passing in both the children and
 * the descent test, which is more ceremony than the twenty-line `walk` each of
 * them already has.
 */

/** Every descendant of `id`, excluding `id` itself, in depth-first order. */
export function collectDescendants(scene: SceneDoc, id: EntityId): EntityId[] {
  const out: EntityId[] = [];
  // A cycle would otherwise loop for ever, and this runs on delete — where the
  // document may already be in the state that made the cycle worth finding.
  const seen = new Set<EntityId>([id]);
  const stack: EntityId[] = [];
  // A loop rather than `push(...children)`: the spread passes one argument per
  // child, and a node with a very high degree overflows the argument limit.
  for (const child of scene.entities.get(id)?.children ?? []) stack.push(child);

  while (stack.length > 0) {
    const next = stack.pop();
    if (next === undefined) break;
    const entity = scene.entities.get(next);
    // One already dropped is still named by a list nobody has swept: see `dropSubtree`.
    if (entity === undefined || seen.has(next)) continue;
    seen.add(next);
    out.push(next);
    for (const child of entity.children) stack.push(child);
  }
  return out;
}

/**
 * Guards reparenting: dropping an entity onto one of its own descendants would
 * detach that subtree from the scene and leak it.
 *
 * Answers `false` for an id the document does not hold, which reads like a guard
 * that passed and is not one — this is not an existence check, and mistaking it
 * for one is how an entity ends up in no branch of the tree. Callers wanting both want `graph.reparentEntity`.
 */
export function isAncestorOf(scene: SceneDoc, ancestorId: EntityId, id: EntityId): boolean {
  const seen = new Set<EntityId>();
  let current = scene.entities.get(id)?.parent ?? null;
  while (current !== null && !seen.has(current)) {
    if (current === ancestorId) return true;
    seen.add(current);
    current = scene.entities.get(current)?.parent ?? null;
  }
  return false;
}

/**
 * Parent chains that close on themselves, one entry per cycle.
 *
 * Lives here, in the module that depends on nothing but the schema, because both
 * ends of the hierarchy need it and they cannot see each other: `graph.ts`
 * reports cycles as violations, and `repairHierarchy` cuts them at load — and
 * `graph.ts` already imports `prefab.ts`, which imports `serialization.ts`.
 *
 * Filtering dangling references cannot find a cycle, which is why load-time
 * repair never caught one: every edge of a cycle points at an entity that
 * exists. What gives it away is that a cycle is unreachable from `rootOrder`, so
 * the hierarchy panel simply does not draw the entities caught in it.
 */
export function cycles(scene: Pick<SceneDoc, 'entities'>): EntityId[][] {
  const found: EntityId[][] = [];
  /** Ids already known to reach a root, or to belong to a cycle reported below. */
  const settled = new Set<EntityId>();

  for (const start of scene.entities.keys()) {
    if (settled.has(start)) continue;

    const path: EntityId[] = [];
    const onPath = new Set<EntityId>();
    let current: EntityId | null = start;

    while (current !== null && !settled.has(current)) {
      if (onPath.has(current)) {
        found.push([...path.slice(path.indexOf(current)), current]);
        break;
      }
      path.push(current);
      onPath.add(current);
      current = scene.entities.get(current)?.parent ?? null;
    }

    for (const id of path) settled.add(id);
  }

  return found;
}

/** Chain of ids from the root down to `id`, inclusive. */
export function entityWorldMatrixPath(scene: SceneDoc, id: EntityId): EntityId[] {
  const path: EntityId[] = [];
  const seen = new Set<EntityId>();
  let current: EntityId | null = id;
  while (current !== null && !seen.has(current)) {
    path.unshift(current);
    seen.add(current);
    current = scene.entities.get(current)?.parent ?? null;
  }
  return path;
}

/**
 * The scene's entities as the Hierarchy lists them, each after its parent: the
 * roots in their order, each followed by its subtree, then whatever no root
 * reaches, in table order. What a list still names and the scene no longer
 * holds is passed over: see `dropSubtree`.
 */
export function hierarchyOrder(scene: SceneDoc): EntityId[] {
  const order: EntityId[] = [];
  const seen = new Set<EntityId>();
  const stack: EntityId[] = [];
  const from = (start: EntityId): void => {
    stack.push(start);
    while (stack.length > 0) {
      const entityId = stack.pop();
      const entity = entityId === undefined ? undefined : scene.entities.get(entityId);
      if (entityId === undefined || entity === undefined || seen.has(entityId)) continue;
      seen.add(entityId);
      order.push(entityId);
      // Reversed onto the stack, so that the first child comes off first.
      for (let i = entity.children.length - 1; i >= 0; i -= 1) {
        const child = entity.children[i];
        if (child !== undefined) stack.push(child);
      }
    }
  };
  for (const root of scene.rootOrder) from(root);
  for (const entityId of scene.entities.keys()) from(entityId);
  return order;
}

/**
 * The entity whose component of `type` is the one drawn, for a type a scene
 * draws one of: the first in the Hierarchy that is shown, everything above it
 * too. `null` when no entity shown holds one.
 *
 * By its place in the Hierarchy, which the person sees and sets, and which a
 * file keeps: by age, a sky added to an entity made before the other's would
 * take over at the next opening.
 */
export function firstShown(scene: SceneDoc, type: ComponentTypeId): EntityId | null {
  const shown = entitiesWith(scene, type).filter((id) =>
    entityWorldMatrixPath(scene, id).every((above) => scene.entities.get(above)?.visible),
  );
  // One, nearly always, and then nothing is walked.
  if (shown.length < 2) return shown[0] ?? null;
  return hierarchyOrder(scene).find((id) => shown.includes(id)) ?? null;
}
