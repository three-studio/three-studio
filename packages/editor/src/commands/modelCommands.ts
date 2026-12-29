import {
  componentsFollowingDrawing,
  componentsOf,
  type CoreRegistries,
  deleteComponent,
  entitiesFromNodes,
  type EntityId,
  findComponent,
  findComponents,
  fixedId,
  insertEntity,
  type ModelNode,
} from '@three-studio/core';
import { modelShape } from '@three-studio/runtime';
import type { MenuSection } from '../registries';
import type { EditorServices } from '../services/services';
import { HIERARCHY_ROW_MENU } from '../shell/menus';
import { defineCommand, type Command } from './command';

/*
 * Taking an imported model apart.
 *
 * A model arrives as one entity drawing a whole file, which is right for placing
 * a prop and useless the moment the author wants to move one door, hide one
 * bolt, or give one panel a different material. Every engine answers this the
 * same way and calls it the same thing: Unity's "Unpack Prefab", Godot's "Make
 * Local". This is that, for a model.
 *
 * One-way, deliberately. The pieces stop following the file, which is the point
 * — a link that is sometimes live is the thing nobody can reason about later.
 * What makes it cheap is that the pieces are ordinary entities carrying ordinary
 * `model` components: the gizmo, the hierarchy, undo, prefabs, the play-mode
 * snapshot and the web export all already work on them.
 */

/** Past this many nodes it is worth saying how many before writing them. */
const CONFIRM_ABOVE = 200;

/**
 * Replaces a model entity with one entity per node of its file.
 *
 * The host keeps its place, its name and everything else the author put on it;
 * the `model` goes, replaced by the sub-tree it was drawing, and with it what
 * each type says goes with the drawing — a copy of it on every piece that draws.
 */
export async function unpackModelEntity(
  registries: CoreRegistries,
  services: EditorServices,
  entityId: EntityId,
): Promise<void> {
  const { project, dialogs, notifications, documents } = services;
  const scene = documents.content();
  const host = scene.entities.get(entityId);
  const component = findComponent(scene, entityId, 'model');
  if (!host || !component || component.assetId === null) return;

  if (component.nodePath !== '') {
    notifications.push({
      kind: 'warning',
      title: 'Already unpacked',
      description: 'This entity draws a single node of its file.',
    });
    return;
  }

  /*
   * Through the project's cache, not a load of this command's own.
   *
   * The paths written below are indices into the tree **as the import settings
   * dress it**, and that is the tree `ModelSystem` will resolve them against. A
   * second, undressed load would hand back paths pointing at different nodes,
   * and the failure would be an unpacked model whose pieces are the wrong
   * pieces — which reads as a corrupt file rather than as a mismatch.
   */
  const shape = await modelShape(project.cache, component.assetId);
  if (shape === null) {
    notifications.push({
      kind: 'warning',
      title: 'Nothing to unpack',
      description: 'This entity points at a model the project cannot load.',
    });
    return;
  }

  if (shape.skinned) {
    notifications.push({
      kind: 'warning',
      title: 'Skinned models cannot be unpacked',
      description:
        'Its meshes read their pose from bones elsewhere in the same tree, and splitting it would leave them pointing at nothing.',
    });
    return;
  }

  const nodes: readonly ModelNode[] = shape.nodes;
  if (nodes.length > CONFIRM_ABOVE) {
    const go = await dialogs.askToConfirm({
      title: 'Unpack this model?',
      message: `It will become ${nodes.length} entities in the hierarchy. This cannot be relinked to the file afterwards.`,
      confirmLabel: 'Unpack',
    });
    if (!go) return;
  }

  // Read after the waits, as the mutation below will find them.
  const following = componentsFollowingDrawing(
    registries,
    componentsOf(registries, documents.content(), entityId),
  );
  const unpacked = entitiesFromNodes(nodes, component.assetId, host.name, following);
  const root = unpacked[0];
  if (!root) return;

  documents.mutate(
    'Unpack model',
    (draft) => {
      if (!draft.entities.has(entityId)) return;

      // The model component goes, and so does what follows the drawing,
      // which every piece that draws now carries. Everything else the author
      // put on the host — a script, a rigid body — stays, which is what
      // "unpack" means, and what the pieces carry rides its body.
      for (const held of findComponents(draft, entityId, 'model')) {
        deleteComponent(draft, entityId, held.id);
      }
      for (const held of following) deleteComponent(draft, entityId, held.id);

      /*
       * The root under the host, every other node under the entity its parent
       * produced. `entitiesFromNodes` hands them back parents first, so
       * `insertEntity` never has to look ahead — and `linkEntity`, inside it,
       * is what writes both ends of the edge.
       */
      for (const { template, parentId } of unpacked) {
        insertEntity(draft, template, parentId ?? entityId);
      }
    },
    { select: [root.template.entity.id] },
  );

  notifications.push({
    kind: 'success',
    title: `Unpacked into ${unpacked.length} ${unpacked.length === 1 ? 'entity' : 'entities'}`,
  });
}

/* One gesture, one family: the model's, beside the body it runs. */
export const unpackModel = defineCommand({
  id: fixedId('command', 'unpackModel'),
  label: () => 'Unpack Model',
  writesScene: true,
  /**
   * Refused where deleting is, for the same reasons: a locked entity keeps what
   * it draws, and what this wrote in place of one a prefab produced would be
   * gone at the next expansion, which builds the instance from the asset again.
   *
   * The last condition is the one nobody would guess: a piece of an
   * already-unpacked model carries a `model` component too, and there is
   * nothing left inside it to take apart — `nodePath` is what tells them apart.
   */
  can: (ctx) => {
    const entityId = ctx.selection.isSingle ? ctx.selection.primary : null;
    if (entityId === null || !ctx.selection.can('delete')) return false;
    return findComponent(ctx.services.documents.content(), entityId, 'model')?.nodePath === '';
  },
  run: async (ctx) => {
    const entityId = ctx.selection.primary;
    if (entityId !== null) await unpackModelEntity(ctx.registries, ctx.services, entityId);
  },
});

export const MODEL_COMMANDS: readonly Command[] = [
  unpackModel,
];

/**
 * Its row in the Hierarchy's menu, between an instance's overrides and Create
 * Prefab. Left out rather than greyed, because it applies to almost nothing: an
 * entity that still draws a whole file. Kept, greyed, while it only waits for
 * Stop: a row that vanished at Play would say nothing about why.
 */
export const unpackModelSection: MenuSection = {
  id: fixedId('menuSection', 'hierarchy.model'),
  menu: HIERARCHY_ROW_MENU,
  order: 40,
  when: (ctx) => unpackModel.can(ctx) || unpackModel.waitsForStop(ctx),
  entries: [unpackModel.id],
};
