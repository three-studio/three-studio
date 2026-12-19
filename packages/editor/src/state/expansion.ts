import type { EntityId, ExpandedScene } from '@three-studio/core';

/**
 * Children as the hierarchy should show them.
 *
 * A produced entity knows its parent, but the parent's `children` list is the
 * document's and cannot name something the document has never heard of. Built
 * once per expansion rather than searched per row, which is the difference
 * between O(n) and O(n²) on a scene full of instances.
 */
export function expandedChildren(expanded: ExpandedScene): Map<EntityId, EntityId[]> {
  const extra = new Map<EntityId, EntityId[]>();

  for (const entity of expanded.scene.entities.values()) {
    if (entity.parent === null) continue;
    const parent = expanded.scene.entities.get(entity.parent);
    if (!parent || parent.children.includes(entity.id)) continue;

    const siblings = extra.get(entity.parent);
    if (siblings) siblings.push(entity.id);
    else extra.set(entity.parent, [entity.id]);
  }

  return extra;
}
