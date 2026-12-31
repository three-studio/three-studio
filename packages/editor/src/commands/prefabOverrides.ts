import {
  applyPrefabOverride,
  componentsOf,
  componentsOfType,
  eachComponent,
  findComponentById,
  idMapOf,
  instancedId,
  instanceOwnerOf,
  isComponentId,
  isEntityId,
  prefabInstanceOf,
  prefabInstanceType,
  putComponent,
  renamedId,
  renameEntityReferences,
  sameData,
  setComponentsOf,
  splitInstancedId,
  type ComponentDoc,
  type ComponentId,
  type ComponentTypeId,
  type CoreRegistries,
  type EntityId,
  type PrefabDoc,
  type PrefabInstanceComponent,
  type PrefabOverride,
  type SceneDoc,
} from '@three-studio/core';

/**
 * Records an edit to an instance's contents as an override on the instance.
 *
 * Called from the ordinary scene commands rather than from each caller, so the
 * gizmo, the Inspector and the hierarchy all get this for free — and none of
 * them has to know whether what it is editing came from a prefab.
 *
 * Silently does nothing for an id the document holds itself; the callers use it
 * as a fallback when their own lookup misses.
 */
export function editInstance(
  registries: CoreRegistries,
  expanded: SceneDoc,
  scene: SceneDoc | PrefabDoc,
  id: EntityId,
  apply: (override: PrefabOverride, current: readonly ComponentDoc[]) => void,
): void {
  const parts = splitInstancedId(id);
  if (!parts) return;

  // Any depth. `parts.local` is the whole path inside the outermost instance —
  // `inner/lampRoot` for a lamp the room placed — and the expansion looks the
  // override up by exactly that. There is no component in the scene for the
  // room's own placement of the lamp, so the scene's instance is where it goes.
  if (!scene.entities.has(parts.owner)) return;
  const component = prefabInstanceOf(scene, parts.owner);
  if (!component) return;

  // The entity as it is drawn, overrides already applied — which is what the
  // caller needs to build the next one from: `expanded` is the document as it
  // stood before the recipe, expanded.
  if (!expanded.entities.has(id)) return;

  const override: PrefabOverride = component.overrides[parts.local] ?? {};
  apply(override, componentsOf(registries, expanded, id));
  // An edit that changes nothing says nothing.
  if (Object.keys(override).length > 0) component.overrides[parts.local] = override;
}

/**
 * Records in an override what an edit changed of a component, field by field:
 * `material.roughness` alone. The instance follows its prefab for the others,
 * which the whole material kept there would have frozen as they were that day.
 */
export function recordChanges(registries: CoreRegistries, override: PrefabOverride, drawn: ComponentDoc, edited: ComponentDoc): void {
  const changes = registries.components.get(drawn.type)?.changes(drawn, edited) ?? {};
  if (Object.keys(changes).length === 0) return;
  override.components = { ...override.components, [drawn.id]: { ...override.components?.[drawn.id], ...changes } };
}

/** The field a path starts in, `material` for `material.color`: what an override held whole before it went by path. */
const wholeOf = (path: string): string => path.split('.', 1).join();

/**
 * Two overrides of one entity as one, `over` having the last word on each
 * field: what the expansion shows of an entity that its own placement and one
 * further out both change, the further one applied last.
 */
export function mergeOverrides(under: PrefabOverride | undefined, over: PrefabOverride): PrefabOverride {
  const merged: PrefabOverride = { ...under, ...over };
  if (under?.transform && over.transform) merged.transform = { ...under.transform, ...over.transform };
  if (under?.components && over.components) {
    merged.components = { ...under.components };
    for (const [id, fields] of idMapOf(over.components, isComponentId)) {
      // A field `over` holds whole answers for each part of it. Kept, a part
      // would be laid over it again: a file sorts its keys, `props` first.
      const others = Object.entries(under.components[id] ?? {}).filter(([path]) => !Object.hasOwn(fields, wholeOf(path)));
      merged.components[id] = { ...Object.fromEntries(others), ...fields };
    }
  }
  return merged;
}

/** Whether an id is an entity of the scene around a prefab, or around an instance of one: what no prefab's file can name. */
type OfScene = (id: EntityId) => boolean;

/** A component without the entities `named` tells, or itself where it names none of them. */
function nameless(registries: CoreRegistries, component: ComponentDoc, named: (id: EntityId) => boolean): ComponentDoc {
  return registries.components.get(component.type)?.renameEntities(component, (id) => (named(id) ? null : undefined)) ?? component;
}

/**
 * Records on each instance `holder` places what its prefab's own file names of
 * the entities `renamed`, by what they are called from now on. A file written
 * since `keptOnInstance` names nothing of a scene. One written before may, and
 * is every other scene's too: the instance's override is what can follow.
 */
export function recordRenamed(
  registries: CoreRegistries,
  drawn: SceneDoc,
  holder: SceneDoc | PrefabDoc,
  renamed: ReadonlyMap<EntityId, EntityId>,
): void {
  if (componentsOfType(holder, 'prefabInstance').size === 0) return;
  for (const [entityId, component] of eachComponent(drawn)) {
    // What a prefab tells one it places shows on the entities that one draws.
    if (instanceOwnerOf(entityId) === null || component.type === 'prefabInstance') continue;
    const bare = nameless(registries, component, (id) => renamedId(renamed, id) !== undefined);
    if (bare === component) continue;
    const [followed = component] = renameEntityReferences(registries, [component], (id) => renamedId(renamed, id));
    editInstance(registries, drawn, holder, entityId, (override) => recordChanges(registries, override, bare, followed));
  }
}

/**
 * What an instance says of `id`, an entity it draws, in two: `own`, what names
 * the scene around it, and the `rest`. A field held whole that names it stays
 * whole, with what is said of its parts: apart from them, it would show again
 * what they changed.
 */
function apart(
  registries: CoreRegistries,
  drawn: SceneDoc,
  id: EntityId,
  override: PrefabOverride,
  ofScene: OfScene,
): { own: PrefabOverride; rest: PrefabOverride } {
  const { components, ...others } = override;
  const own: Record<ComponentId, Record<string, unknown>> = {};
  const rest: Record<ComponentId, Record<string, unknown>> = {};
  for (const [componentId, said] of idMapOf(components ?? {}, isComponentId)) {
    const component = findComponentById(drawn, id, componentId);
    const definition = component && registries.components.get(component.type);
    const naming = new Set<string>();
    if (component && definition) {
      for (const [path, value] of Object.entries(said)) {
        const laid = definition.withChanges(component, { [path]: value });
        const fields = Object.keys(definition.changes(nameless(registries, laid, ofScene), laid));
        if (fields.some((field) => field === path || wholeOf(field) === path)) naming.add(path);
      }
    }
    for (const [path, value] of Object.entries(said)) {
      const side = naming.has(path) || naming.has(wholeOf(path)) ? own : rest;
      side[componentId] = { ...side[componentId], [path]: value };
    }
  }
  return {
    own: Object.keys(own).length === 0 ? {} : { components: own },
    rest: Object.keys(rest).length === 0 ? others : { ...others, components: rest },
  };
}

/**
 * Takes what names the scene around it out of a prefab's file, before it is
 * written, and answers what the instance left there says instead, to be drawn as
 * it was. An id is one scene's: kept in the file, it had every enemy aim the
 * player of the scene the first one was made in.
 */
export function keptOnInstance(registries: CoreRegistries, drawn: SceneDoc, prefab: PrefabDoc): Record<EntityId, PrefabOverride> {
  const kept: Record<EntityId, PrefabOverride> = {};
  const ofScene: OfScene = (id) => drawn.entities.has(id) && !prefab.entities.has(instanceOwnerOf(id) ?? id);
  for (const [entityId, component] of eachComponent(prefab)) {
    if (component.type === 'prefabInstance') {
      // What a prefab it places is told, as a squad tells its enemies.
      for (const [localId, override] of idMapOf(component.overrides, isEntityId)) {
        const id = instancedId(entityId, localId);
        const { own, rest } = apart(registries, drawn, id, override, ofScene);
        if (!own.components) continue;
        kept[id] = own;
        if (Object.keys(rest).length > 0) component.overrides[localId] = rest;
        else delete component.overrides[localId];
      }
      continue;
    }
    const bare = nameless(registries, component, ofScene);
    if (bare === component) continue;
    putComponent(prefab, entityId, bare);
    recordChanges(registries, (kept[entityId] ??= {}), bare, component);
  }
  return kept;
}

/**
 * `prefab` with what one of its instances changes folded in, as the expansion
 * folds it. The instance is drawn the same after, saying `kept` alone: what is
 * its own — `namesScene` where some of it names the scene around it — and what
 * the prefab cannot take, `refused` naming the types of those components.
 * `applied` counts the entities that changed the prefab.
 */
export function foldIntoPrefab(
  registries: CoreRegistries,
  drawn: SceneDoc,
  prefab: PrefabDoc,
  instanceId: EntityId,
  instance: PrefabInstanceComponent,
): {
  after: PrefabDoc;
  applied: number;
  kept: Record<EntityId, PrefabOverride>;
  namesScene: boolean;
  refused: ReadonlySet<ComponentTypeId>;
} {
  const after = structuredClone(prefab);
  const kept: Record<EntityId, PrefabOverride> = {};
  const refused = new Set<ComponentTypeId>();
  let applied = 0;

  const ofScene: OfScene = (id) => drawn.entities.has(id) && instanceOwnerOf(id) !== instanceId;
  const sent: Record<EntityId, PrefabOverride> = {};
  for (const [localId, override] of idMapOf(instance.overrides, isEntityId)) {
    const { own, rest } = apart(registries, drawn, instancedId(instanceId, localId), override, ofScene);
    if (own.components) kept[localId] = own;
    if (Object.keys(rest).length > 0) sent[localId] = rest;
  }
  const namesScene = Object.keys(kept).length > 0;

  // In the prefab's own words: what this instance calls `host/turret` is
  // `turret` in the file, where each instance finds its own. Written as it was,
  // every tank's script aimed this one's turret, and in another scene none.
  const { overrides } = prefabInstanceType.renameEntities({ ...instance, overrides: sent }, (id) => {
    const inside = splitInstancedId(id);
    return inside?.owner === instanceId ? inside.local : undefined;
  });

  for (const [localId, override] of idMapOf(overrides, isEntityId)) {
    // A key with a path is about something a prefab *this* prefab places, so it
    // belongs on that placement rather than on an entity here — pushed one
    // level in, over what the placement says already.
    const nested = splitInstancedId(localId);
    if (nested !== null) {
      const placement = prefabInstanceOf(after, nested.owner);
      if (!placement) continue;
      const said = placement.overrides[nested.local] ?? {};
      const merged = mergeOverrides(said, override);
      if (sameData(merged, said)) continue;
      placement.overrides[nested.local] = merged;
      applied += 1;
      continue;
    }

    const before = prefab.entities.get(localId);
    const entity = after.entities.get(localId);
    if (!before || !entity) continue; // The prefab was restructured; drop the stale override.

    const held = componentsOf(registries, after, localId);
    const folded = applyPrefabOverride(registries, entity, held, override);
    setComponentsOf(after, localId, folded);

    const left: PrefabOverride = { ...kept[localId] };
    // Where the root sits is the placement, not the shape: applying it would
    // move every instance of the prefab to wherever this one happens to stand.
    // Unity draws the line in the same place, and on the same side of scale —
    // how big the thing is belongs to the prefab.
    if (localId === after.root) {
      for (const part of ['position', 'rotation'] as const) {
        if (sameData(entity.transform[part], before.transform[part])) continue;
        left.transform = { ...left.transform, [part]: entity.transform[part] };
        entity.transform[part] = before.transform[part];
      }
    }
    // Not folded in, and still said here: what no longer fits its component's
    // type, which is handed back as it was, and what is said of a component
    // whose module is absent, which nobody here can read. One the prefab lost
    // is neither, and what is said of it goes.
    for (const [id, said] of idMapOf(sent[localId]?.components ?? {}, isComponentId)) {
      const type =
        held.find((component) => component.id === id && folded.includes(component))?.type ??
        [...prefab.unknownComponents].find(([, { components }]) => components.get(localId)?.has(id))?.[0];
      if (type === undefined) continue;
      left.components = { ...left.components, [id]: { ...left.components?.[id], ...said } };
      refused.add(type);
    }
    if (Object.keys(left).length > 0) kept[localId] = left;
    if (!sameData(entity, before) || !sameData(folded, held)) applied += 1;
  }

  return { after, applied, kept, namesScene, refused };
}
