import {
  componentsOf,
  idMapOf,
  isComponentId,
  prefabInstanceOf,
  splitInstancedId,
  type ComponentDoc,
  type ComponentId,
  type CoreRegistries,
  type EntityId,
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
