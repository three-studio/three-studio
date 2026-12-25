import {
  applyPrefabOverride,
  componentsOf,
  idMapOf,
  isComponentId,
  isEntityId,
  prefabInstanceOf,
  prefabInstanceType,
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
  scene: SceneDoc,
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
  component.overrides[parts.local] = override;
}

/**
 * Writes one property of a component, at any depth, into an override.
 *
 * `applyOverride` merges at the top level of a component, so a change to
 * `material.color` has to store the whole material. That is the shape it reads,
 * and storing the leaf alone would quietly drop every sibling property.
 */
export function overrideComponentPath(
  override: PrefabOverride,
  current: readonly ComponentDoc[],
  componentId: ComponentId,
  path: readonly string[],
  value: unknown,
): void {
  const component = current.find((candidate) => candidate.id === componentId);
  const head = path[0];
  const last = path.at(-1);
  if (!component || head === undefined || last === undefined) return;

  let stored: unknown = value;
  if (path.length > 1) {
    // Walked by key, an array's index included: a component's fields are
    // records and tuples alike.
    const root: unknown = structuredClone(Reflect.get(component, head));
    let target: unknown = root;
    for (const key of path.slice(1, -1)) {
      if (typeof target !== 'object' || target === null) return;
      target = Reflect.get(target, key);
    }
    if (typeof target !== 'object' || target === null) return;
    Reflect.set(target, last, value);
    stored = root;
  }

  const components = override.components ?? {};
  components[componentId] = { ...components[componentId], [head]: stored };
  override.components = components;
}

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
      merged.components[id] = { ...under.components[id], ...fields };
    }
  }
  return merged;
}

/**
 * `prefab` with what one of its instances changes folded in, as the expansion
 * folds it. The instance is drawn the same after, saying `kept` alone: what is
 * its own, and what the prefab cannot take, `refused` naming the types of those
 * components. `applied` counts the entities that changed the prefab.
 */
export function foldIntoPrefab(
  registries: CoreRegistries,
  prefab: PrefabDoc,
  instanceId: EntityId,
  instance: PrefabInstanceComponent,
): { after: PrefabDoc; applied: number; kept: Record<EntityId, PrefabOverride>; refused: ReadonlySet<ComponentTypeId> } {
  const after = structuredClone(prefab);
  const kept: Record<EntityId, PrefabOverride> = {};
  const refused = new Set<ComponentTypeId>();
  let applied = 0;
  // In the prefab's own words: what this instance calls `host/turret` is
  // `turret` in the file, where each instance finds its own. Written as it was,
  // every tank's script aimed this one's turret, and in another scene none.
  const { overrides } = prefabInstanceType.renameEntities(instance, (id) => {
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

    const left: PrefabOverride = {};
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
    for (const [id, said] of idMapOf(instance.overrides[localId]?.components ?? {}, isComponentId)) {
      const type =
        held.find((component) => component.id === id && folded.includes(component))?.type ??
        [...prefab.unknownComponents].find(([, { components }]) => components.get(localId)?.has(id))?.[0];
      if (type === undefined) continue;
      left.components = { ...left.components, [id]: said };
      refused.add(type);
    }
    if (Object.keys(left).length > 0) kept[localId] = left;
    if (!sameData(entity, before) || !sameData(folded, held)) applied += 1;
  }

  return { after, applied, kept, refused };
}
