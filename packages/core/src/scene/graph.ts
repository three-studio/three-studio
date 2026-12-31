import { PREFAB_ID_SEPARATOR } from '../constants';
import { createEntityId, type EntityId } from '../ids';
import { takeOut } from '../takeOut';
import { copyComponentsOf, dropComponentsOf, setComponentsOf } from './components';
import type { EntityTemplate } from './entity';
import { collectDescendants, cycles, isAncestorOf } from './query';
import type { EntityDoc, SceneDoc } from './schema';

/*
 * The one place the hierarchy is edited.
 *
 * The tree is stored three times over — `child.parent`, `parent.children[]` and
 * `scene.rootOrder` — which is what makes reparenting O(1) and immer patches
 * shallow. The price is that three writes have to agree, and until this
 * module existed the only thing checking that was `repairHierarchy`, at load
 * time. An edit that broke an edge stayed broken for the rest of the session.
 *
 * Two rules hold everything here together.
 *
 * **Refuse rather than corrupt.** Every function checks its arguments against
 * the document and returns `false` — or `[]`, or `null` — when the operation
 * cannot be performed. A partial write is worse than no write: the entity that
 * a partial write loses is still rendered, still clickable, and reachable from nothing.
 *
 * **Never throw.** These run inside immer producers. An exception there leaves
 * the draft half-applied and the message reaches no one, so a refusal is a
 * return value the caller can notify about, not a failure it has to catch.
 *
 * They take a `SceneDoc` or an immer draft of one indifferently — a draft
 * behaves like the object, so there is one implementation rather than two —,
 * and a running world's own copy of one (`liveScene`).
 *
 * What they link, move and remove is refused when the scene does not hold it,
 * whatever the form of its id. The editor's document never holds an
 * `owner/local` id, what an expansion produced: the hierarchy shows those rows
 * and cannot move them, and the check of what the scene holds refuses them. A
 * running world's scene holds its expansion, and a game destroys what a prefab
 * placed, and parents under it, as it does anything else.
 */

/**
 * Whether an entity may be made under this id: not `owner/local`, the form of
 * one a prefab expansion produced. Asked of a new entity's own id and of what a
 * copy is made from, never of an edge or a removal.
 *
 * In the editor's document such an entity would collide with what the next
 * expansion produces; in a running world, what a prefab places is placed by
 * `placePrefab`, and a spawn takes a fresh id.
 *
 * By the separator alone, and not by whether the id splits: an id with an empty
 * half names no entity the expansion produced and is still not one to make.
 */
function isDocumentId(id: EntityId): boolean {
  return !id.includes(PREFAB_ID_SEPARATOR);
}

/** The list `parentId` holds its children in, or `undefined` if there is none. */
function siblingsOf(scene: SceneDoc, parentId: EntityId | null): EntityId[] | undefined {
  if (parentId === null) return scene.rootOrder;
  return scene.entities.get(parentId)?.children;
}

/**
 * Whether `id` may be linked under `parentId`.
 *
 * Split out because `reparentEntity` has to know the answer *before* it unlinks
 * anything: checking afterwards would leave an entity detached from a move that
 * then turned out to be illegal.
 */
function canLink(scene: SceneDoc, id: EntityId, parentId: EntityId | null): boolean {
  if (!scene.entities.has(id)) return false;
  if (parentId === null) return true;
  if (parentId === id) return false;
  if (!scene.entities.has(parentId)) return false;
  // Dropping a node onto its own descendant would take the subtree out of the
  // scene with no way back to it.
  return !isAncestorOf(scene, id, parentId);
}

/** Detaches `id` from whichever list holds it, leaving `parent` as it was. */
export function unlinkEntity(scene: SceneDoc, id: EntityId): boolean {
  const entity = scene.entities.get(id);
  if (!entity) return false;

  if (entity.parent === null) {
    scene.rootOrder = scene.rootOrder.filter((child) => child !== id);
    return true;
  }
  const parent = scene.entities.get(entity.parent);
  if (!parent) return false;
  parent.children = parent.children.filter((child) => child !== id);
  return true;
}

/**
 * Attaches `id` under `parentId`, at `index` or at the end.
 *
 * Assumes `id` is currently in no list — `reparentEntity` is what pairs this
 * with `unlinkEntity`. Linking something twice would put it in two lists, which
 * `validateHierarchy` reports and nothing else would notice.
 */
export function linkEntity(
  scene: SceneDoc,
  id: EntityId,
  parentId: EntityId | null,
  index?: number,
): boolean {
  if (!canLink(scene, id, parentId)) return false;

  const siblings = siblingsOf(scene, parentId);
  if (!siblings) return false;

  const entity = scene.entities.get(id);
  if (!entity) return false;
  entity.parent = parentId;

  const at = index === undefined || index < 0 || index > siblings.length ? siblings.length : index;
  siblings.splice(at, 0, id);
  return true;
}

/**
 * Adds an entity the document does not have yet, and links it in one step.
 *
 * Takes the entity and its components together, because they now live in two
 * places and inserting one without the other is a half-written document — the
 * failure this module exists to prevent, in a second dimension.
 */
export function insertEntity(
  scene: SceneDoc,
  template: EntityTemplate,
  parentId: EntityId | null = null,
  index?: number,
): boolean {
  const { entity } = template;
  if (!isDocumentId(entity.id) || scene.entities.has(entity.id)) return false;
  if (parentId !== null && !scene.entities.has(parentId)) return false;

  scene.entities.set(entity.id, entity);
  setComponentsOf(scene, entity.id, template.components);
  if (linkEntity(scene, entity.id, parentId, index)) return true;

  // Unreachable as long as the checks above and `canLink` agree, but leaving a
  // half-inserted entity behind is the failure this module exists to prevent.
  scene.entities.delete(entity.id);
  dropComponentsOf(scene, entity.id);
  return false;
}

/**
 * Moves `id` under `parentId`.
 *
 * Only the edges: the transform is the caller's business, because keeping an
 * object where it is across a reparent needs world matrices, and this package
 * has no maths in it. See `transformSpace.localTransformUnder`.
 */
export function reparentEntity(
  scene: SceneDoc,
  id: EntityId,
  parentId: EntityId | null,
  index?: number,
): boolean {
  // Asked first, and this is the whole of it: `isAncestorOf` answers `false`
  // for an id the document does not have, so the ancestor guard alone looks
  // like it passed. It is not an existence check.
  if (!canLink(scene, id, parentId)) return false;
  if (!unlinkEntity(scene, id)) return false;
  return linkEntity(scene, id, parentId, index);
}

/** What was dropped and is still named by the list that held it, by that list's parent: `null` for the roots. */
export type ListsToSweep = Map<EntityId | null, EntityId[]>;

/**
 * Takes `id` and everything under it out of the scene, and says what went; the
 * list that held `id` still names it, and is noted in `toSweep`.
 *
 * Apart from `sweepLists` because taking one id out of a list walks all of it:
 * a game destroys ten thousand entities one call at a time, and their list was
 * walked ten thousand times. Until it is swept, a list may name what the scene
 * no longer holds, and whoever walks one passes over it.
 */
export function dropSubtree(scene: SceneDoc, id: EntityId, toSweep: ListsToSweep): EntityId[] {
  const entity = scene.entities.get(id);
  if (!entity) return [];

  // Its own list alone: those of its descendants go with it.
  const dropped = toSweep.get(entity.parent);
  if (dropped) dropped.push(id);
  else toSweep.set(entity.parent, [id]);

  const removed = [id, ...collectDescendants(scene, id)];
  for (const victim of removed) {
    scene.entities.delete(victim);
    // Components are keyed by entity id, not held by the entity, so deleting
    // one no longer takes them with it. Left behind they would be unreachable,
    // still serialised, and still counted by every query — invisible in exactly
    // the way a detached entity was.
    dropComponentsOf(scene, victim);
  }
  return removed;
}

/**
 * Takes what was dropped out of each list `toSweep` notes, and empties it. An id
 * linked again since keeps the place it was given then.
 *
 * Each list is replaced rather than spliced: an immer draft writes one patch for
 * a new list, and one for each entity after a hole.
 */
export function sweepLists(scene: SceneDoc, toSweep: ListsToSweep): void {
  for (const [parentId, dropped] of toSweep) {
    const parent = parentId === null ? null : scene.entities.get(parentId);
    // It went too, its list with it.
    if (parent === undefined) continue;
    const staying = (parent?.children ?? scene.rootOrder).slice();
    takeOut(staying, dropped);
    if (parent === null) scene.rootOrder = staying;
    else parent.children = staying;
  }
  toSweep.clear();
}

/**
 * Deletes each of `ids` and everything under it, and says what went.
 *
 * The ids come back because the caller has to clean up after them — the
 * selection above all, which is how an undo of an Add leaves the gizmo pointing
 * at an entity that no longer exists.
 */
export function removeSubtrees(scene: SceneDoc, ids: readonly EntityId[]): EntityId[] {
  const toSweep: ListsToSweep = new Map();
  const removed = ids.flatMap((id) => dropSubtree(scene, id, toSweep));
  sweepLists(scene, toSweep);
  return removed;
}

/** `removeSubtrees` of one. */
export function removeSubtree(scene: SceneDoc, id: EntityId): EntityId[] {
  return removeSubtrees(scene, [id]);
}

/**
 * Deep-copies `id` and its descendants under `parentId`, returning the new id.
 *
 * `name` is the copy's name and only the root's: descendants keep theirs, which
 * is what Unity and Blender do — a duplicated `Parent` gives `Parent (1)` whose
 * child is still `Child`. Naming is the caller's job because it is a question
 * about the whole document (what names are taken), not about this subtree.
 *
 * `renamed` gains each source id and its copy's, for the caller to make what
 * the copies name follow them (`renameEntityReferences`).
 */
export function cloneSubtree(
  scene: SceneDoc,
  sourceId: EntityId,
  parentId: EntityId | null,
  name?: string,
  renamed?: Map<EntityId, EntityId>,
): EntityId | null {
  const source = scene.entities.get(sourceId);
  if (!source || !isDocumentId(sourceId)) return null;

  const copy: EntityDoc = {
    ...deepCopy(source),
    id: createEntityId(),
    name: name ?? source.name,
    parent: null,
    children: [],
  };

  scene.entities.set(copy.id, copy);
  // Ids and all: a component id is unique within its entity, and an override
  // names one by it.
  copyComponentsOf(scene, sourceId, copy.id, deepCopy);
  if (!linkEntity(scene, copy.id, parentId)) {
    scene.entities.delete(copy.id);
    dropComponentsOf(scene, copy.id);
    return null;
  }

  renamed?.set(sourceId, copy.id);
  for (const childId of source.children) cloneSubtree(scene, childId, copy.id, undefined, renamed);
  return copy.id;
}

/**
 * A copy of plain data, through JSON.
 *
 * `structuredClone` is the obvious choice and it refuses an immer draft, which
 * is a Proxy — the old call site materialised the draft with `current()` first,
 * for which this package would have to depend on immer, and it depends on
 * nothing. Reading through the Proxy and writing JSON has neither problem, and
 * it is exact for an `EntityDoc` by construction: the document is defined as
 * what `serializeScene` writes to disk, so anything JSON loses here is
 * something a save loses too.
 *
 * It is given an entity or one component, and never a Map: JSON writes a Map as
 * `{}`, and the copy would be an empty one with nothing to say so.
 */
function deepCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Every way the three stored copies of the tree disagree, in plain words.
 *
 * A list rather than a boolean: a message naming the entity and the edge is the
 * difference between ten minutes and an afternoon. Empty means sound.
 *
 * Wired as a DEV assertion after every mutation (the editor's `documents.mutate`), so the
 * next operation that breaks an edge says so at once instead of waiting for a
 * reload to be quietly repaired by `repairHierarchy`.
 */
export function validateHierarchy(scene: SceneDoc): string[] {
  const problems: string[] = [];

  /** Which list claims each entity, so being in two is visible. */
  const claimedBy = new Map<EntityId, string[]>();
  const claim = (id: EntityId, by: string) => {
    const holders = claimedBy.get(id);
    if (holders) holders.push(by);
    else claimedBy.set(id, [by]);
  };

  for (const [index, id] of scene.rootOrder.entries()) {
    if (!scene.entities.has(id)) {
      problems.push(`rootOrder[${index}] is "${id}", which is not in the table`);
      continue;
    }
    claim(id, 'rootOrder');
  }

  for (const [id, entity] of scene.entities) {
    if (entity.id !== id) problems.push(`entities["${id}"] holds an entity whose id is "${entity.id}"`);

    for (const [index, childId] of entity.children.entries()) {
      if (!scene.entities.has(childId)) {
        problems.push(`"${id}".children[${index}] is "${childId}", which is not in the table`);
        continue;
      }
      claim(childId, `"${id}".children`);
    }

    if (entity.parent === null) continue;

    const parent = scene.entities.get(entity.parent);
    if (!parent) {
      problems.push(`"${id}".parent is "${entity.parent}", which is not in the table`);
    } else if (!parent.children.includes(id)) {
      problems.push(`"${id}" claims "${entity.parent}" as its parent, which does not list it`);
    }
  }

  for (const id of scene.entities.keys()) {
    const holders = claimedBy.get(id) ?? [];
    if (holders.length === 0) {
      problems.push(`"${id}" is in no children list and not in rootOrder — unreachable`);
    } else if (holders.length > 1) {
      problems.push(`"${id}" appears in ${holders.length} lists: ${holders.join(', ')}`);
    }
  }

  // Components keyed by an entity that is not there. Nothing draws them and
  // nothing lists them, but a save writes them out and every query counts them,
  // so the only way to notice is to ask.
  const unknown = [...scene.unknownComponents].map(([type, { components }]) => [type, components] as const);
  for (const [type, table] of [...scene.components, ...unknown]) {
    for (const entityId of table.keys()) {
      if (!scene.entities.has(entityId)) {
        problems.push(`components.${type} holds "${entityId}", which is not in the entity table`);
      }
    }
  }

  problems.push(...cycles(scene).map((chain) => `cycle: ${chain.join(' → ')}`));
  return problems;
}
