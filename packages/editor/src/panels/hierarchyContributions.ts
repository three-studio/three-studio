import {
  brokenReferencesOf,
  findComponents,
  fixedId,
  type CommandId,
  type EntityId,
  type HierarchyDecorationId,
  type RowButtonId,
  type SceneDoc,
  prefabKind,
} from '@three-studio/core';
import type { RuntimeRegistries } from '@three-studio/runtime';
import type { Icon } from '@three-studio/ui';
import { Eye, EyeOff, Trash2 } from 'lucide-react';
import { deleteSelected, toggleVisibility } from '../commands/editCommands';
import type { EditorServices } from '../services/services';
import type { Selection } from '../state/selection';
import type { Row } from './hierarchyRows';

/*
 * What marks a Hierarchy row and what buttons it carries, by registration: the
 * kernel's prefab tint and broken mark, its eye and trash, and a module's lock
 * or solo beside them.
 *
 * Asked for the rows on screen alone, at each render of the rows. The broken
 * mark used to be prepared for the whole scene — a walk of ten thousand
 * entities at every component edit, to mark the fifty rows anyone could see —;
 * each contribution now reads its own row's entity, and nothing is cached.
 */

/** One line of the Hierarchy, as a decoration and a row button read it. */
export type HierarchyRow = Row;

/** What a decoration says of a row. */
export interface RowDecoration {
  /** The row's ink while it is not selected: the first decoration to give one decides. */
  readonly tint?: 'prefab';
  /** What is wrong with it: its name in the error ink, and these lines in its tooltip, every decoration's in order. */
  readonly problems?: readonly string[];
}

export interface DecorationContext {
  /** The expanded scene the rows were built from. */
  readonly scene: SceneDoc;
  readonly registries: RuntimeRegistries;
  readonly services: EditorServices;
}

export interface HierarchyDecoration {
  readonly id: HierarchyDecorationId;
  /** Asked for each row on screen, at each render of the rows: it reads the row's own entity, never the whole scene. */
  decorate(row: HierarchyRow, context: DecorationContext): RowDecoration | null;
}

export interface RowButton {
  readonly id: RowButtonId;
  /** What a click runs: on the row's entity, or on the selection when the row is in it. */
  readonly command: CommandId;
  readonly targets: 'row' | 'selection';
  readonly icon: Icon;
  /** Its tooltip. Given the window, as a decoration is, so a module's button can read its own state there. */
  label(row: HierarchyRow, context: DecorationContext): string;
  /** A state the row shows at rest — a hidden entity's shut eye —: while it holds, the button stays in sight, with this icon. */
  readonly shows?: { readonly when: (row: HierarchyRow, context: DecorationContext) => boolean; readonly icon: Icon };
  /** The trash's red under the pointer. */
  readonly tone?: 'danger';
}

/**
 * Every decoration's answer for one row, merged in registration order: the
 * first tint, every problem; `null` when none answers, which is nearly every
 * row, so a plain row allocates nothing. A decoration that throws is skipped
 * this time and said once; the `try` is written here, per row, so that the path
 * that does not throw allocates nothing either.
 */
export function decorateRow(
  decorations: readonly HierarchyDecoration[],
  row: HierarchyRow,
  context: DecorationContext,
): RowDecoration | null {
  let tint: RowDecoration['tint'];
  let problems: readonly string[] | undefined;
  let merged: string[] | null = null;
  for (const decoration of decorations) {
    let answer: RowDecoration | null;
    try {
      answer = decoration.decorate(row, context);
    } catch (error) {
      context.services.console.fault({ kind: 'Hierarchy decoration', id: decoration.id }, error);
      continue;
    }
    if (answer === null) continue;
    tint ??= answer.tint;
    if (answer.problems === undefined || answer.problems.length === 0) continue;
    if (problems === undefined) {
      problems = answer.problems;
    } else {
      merged ??= [...problems];
      merged.push(...answer.problems);
      problems = merged;
    }
  }
  if (tint === undefined && problems === undefined) return null;
  if (tint === undefined) return { problems: problems ?? [] };
  return problems === undefined ? { tint } : { tint, problems };
}

/** A button's tooltip for this row; its id when its `label` throws, said once. */
export function rowButtonLabel(button: RowButton, row: HierarchyRow, context: DecorationContext): string {
  try {
    return button.label(row, context);
  } catch (error) {
    context.services.console.fault({ kind: 'row button', id: button.id }, error);
    return button.id;
  }
}

/** The icon a button keeps in sight at rest on this row, or `null`: none when its `shows` throws, said once. */
export function rowButtonResting(button: RowButton, row: HierarchyRow, context: DecorationContext): Icon | null {
  if (button.shows === undefined) return null;
  try {
    return button.shows.when(row, context) ? button.shows.icon : null;
  } catch (error) {
    context.services.console.fault({ kind: 'row button', id: button.id }, error);
    return null;
  }
}

/** What a button's click runs its command on: the row's entity, or the whole selection when the button says so and the row is in it. */
export function rowButtonTargets(button: RowButton, entityId: EntityId, selection: Selection): readonly EntityId[] {
  return button.targets === 'selection' && selection.has(entityId) ? selection.ids : [entityId];
}

const PREFAB_TINT: RowDecoration = { tint: 'prefab' };

/** A row a prefab produced takes the prefab's ink: shown and selectable, but not the scene's. */
export const prefabTint: HierarchyDecoration = {
  id: fixedId('hierarchyDecoration', 'prefabTint'),
  decorate: (row) => (row.instance === null ? null : PREFAB_TINT),
};

/**
 * A row naming anything the project does not have — a model, a texture in a
 * material slot, a prefab —, an entity the scene does not, or a prefab this
 * build refused to read. It used to be prefabs only, and the reason holds for
 * all of them: an entity that draws nothing reads as an entity that is empty,
 * and a door whose frame was deleted reads as a door. A refused prefab is left
 * out of the library, so its instance draws empty as a missing one's does, and
 * is said in words of its own: the file is there.
 */
export const brokenReferences: HierarchyDecoration = {
  id: fixedId('hierarchyDecoration', 'brokenReferences'),
  decorate: (row, { scene, registries, services }) => {
    const entityId = row.entity.id;
    const { assets, entitiesNamedBy } = brokenReferencesOf(
      registries,
      scene,
      entityId,
      (assetId) => services.assets.byId(assetId) !== undefined,
    );
    const refusedPrefabs = services.assets.library(prefabKind).refused;
    let refused: string[] | null = null;
    if (refusedPrefabs.size > 0) {
      for (const instance of findComponents(scene, entityId, 'prefabInstance')) {
        const file = instance.assetId === null ? undefined : refusedPrefabs.get(instance.assetId);
        if (file !== undefined) (refused ??= []).push(`Its prefab could not be read: ${file.path}`);
      }
    }
    if (assets.length === 0 && entitiesNamedBy.length === 0 && refused === null) return null;
    const problems: string[] = [];
    if (assets.length > 0) problems.push(`Not in this project: ${assets.join(', ')}`);
    for (const type of entitiesNamedBy) {
      problems.push(`Its ${registries.components.get(type)?.label ?? type} names an entity this scene does not have`);
    }
    if (refused !== null) problems.push(...refused);
    return { problems };
  },
};

/**
 * The row's eye. The row's own entity, not the selection: this eye belongs to
 * this line. A hidden entity's stays shut in sight, which is how the row says
 * it is hidden.
 */
export const visibilityButton: RowButton = {
  id: fixedId('rowButton', 'visibility'),
  command: toggleVisibility.id,
  targets: 'row',
  icon: Eye,
  label: (row) => (row.entity.visible ? 'Hide' : 'Show'),
  shows: { when: (row) => !row.entity.visible, icon: EyeOff },
};

/** The row's trash: the selection holding the row, or the row alone. Deleting is undoable, so a mis-click costs one Cmd+Z. */
export const deleteButton: RowButton = {
  id: fixedId('rowButton', 'delete'),
  command: deleteSelected.id,
  targets: 'selection',
  icon: Trash2,
  label: () => 'Delete object',
  tone: 'danger',
};

export const KERNEL_DECORATIONS: readonly HierarchyDecoration[] = [prefabTint, brokenReferences];
export const KERNEL_ROW_BUTTONS: readonly RowButton[] = [visibilityButton, deleteButton];
