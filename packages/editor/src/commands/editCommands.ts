import { createEntity, fixedId } from '@three-studio/core';
import {
  selectCanRedo,
  selectCanUndo,
  selectRedoLabel,
  selectUndoLabel,
  selectWindowUnsaved,
} from '../services/documents';
import { defineCommand, type Command, type EditorContext } from './command';
import { addEntityInView } from './placeEntity';
import { deleteSelection, duplicateSelection, groupSelection, setEntityVisible } from './sceneCommands';

/*
 * The gestures on the open document: history, saving, and what can be done to a
 * selection.
 *
 * What this replaces is not four copies of the same code — it is four copies of
 * the same *decision*, which had already drifted. Select a locked entity and:
 * Cmd+G asked `Selection.can('group')`, which a lock refuses; Add ▸ Group
 * Selection asked `selection.length === 0`, which it does not — so the menu
 * grouped the object the shortcut had just refused to touch. A padlock that
 * stops one path and not the other is the padlock defect in a second costume:
 * the capability was wired once, and three callers out of four used it.
 *
 * Counted before the registry was written: nine activation decisions across four
 * files, with `duplicate` written three times and `delete` three times. And two
 * gestures existed on one side only — `group` had no Edit-menu entry, and Cmd+S
 * saved a document the menu greyed out as unmodified.
 */

/** Whether the one entity a context names is currently visible. */
function visibleIn(ctx: EditorContext): boolean {
  return ctx.selection.entities()[0]?.visible ?? true;
}

export const undo = defineCommand({
  id: fixedId('command', 'undo'),
  keys: ['Mod+Z'],
  label: (ctx) => {
    const entry = selectUndoLabel(ctx.services.documents.store.getState());
    return entry === null ? 'Undo' : `Undo ${entry}`;
  },
  writesScene: true,
  can: (ctx) => selectCanUndo(ctx.services.documents.store.getState()),
  run: (ctx) => ctx.services.documents.undo(),
});

export const redo = defineCommand({
  id: fixedId('command', 'redo'),
  keys: ['Mod+Shift+Z', 'Mod+Y'],
  label: (ctx) => {
    const entry = selectRedoLabel(ctx.services.documents.store.getState());
    return entry === null ? 'Redo' : `Redo ${entry}`;
  },
  writesScene: true,
  can: (ctx) => selectCanRedo(ctx.services.documents.store.getState()),
  run: (ctx) => ctx.services.documents.redo(),
});

export const save = defineCommand({
  id: fixedId('command', 'save'),
  keys: ['Mod+S'],
  label: () => 'Save Scene',
  /**
   * The menu greyed this out on a clean document and Cmd+S wrote the file
   * anyway. Harmless, and exactly the shape of the divergence one command per
   * gesture exists to make impossible.
   *
   * The window's unsaved work, not the active document's. With a prefab open
   * the active document is the prefab, and asking it alone could not see the
   * scene's edits: Cmd+S did nothing, with the scene unsaved behind an
   * untouched prefab. Save Scene writes both.
   */
  can: (ctx) =>
    !ctx.services.project.store.getState().saving && selectWindowUnsaved(ctx.services.documents.store.getState()),
  run: (ctx) => {
    void ctx.services.project.save();
  },
});

/**
 * Shows every gesture that can act right now.
 *
 * A command rather than a special case in the key handler, so its key comes
 * out of the one binding table like every other. It lists itself, which is
 * what VS Code does too: running it from inside closes the palette and opens
 * it again, and nothing is worse for the entry being there.
 */
export const openCommandPalette = defineCommand({
  id: fixedId('command', 'openCommandPalette'),
  // What VS Code, Unity and Blender all put it on. `Mod+P` alone is "go to
  // file" in most of them, and this project has no files to go to.
  keys: ['Mod+Shift+P'],
  label: () => 'Command Palette…',
  can: () => true,
  run: (ctx) => ctx.services.ui.openPalette(),
});

export const duplicate = defineCommand({
  id: fixedId('command', 'duplicate'),
  keys: ['Mod+D'],
  label: (ctx) =>
    ctx.selection.isMultiple ? `Duplicate ${ctx.selection.size} Objects` : 'Duplicate',
  writesScene: true,
  can: (ctx) => ctx.selection.can('duplicate'),
  run: (ctx) => duplicateSelection(ctx.services.documents, ctx.registries, ctx.selection),
});

export const deleteSelected = defineCommand({
  id: fixedId('command', 'delete'),
  /*
   * Both keys delete, and their order is not cosmetic: a menu draws the first.
   * A Mac keyboard's delete key *is* Backspace and every Mac menu shows `⌫` for
   * it; a PC has a separate Del and shows that. The menus used to say this as
   * `isMac ? '⌫' : 'Del'` written into each of them by hand.
   */
  keys: ['Delete', 'Backspace'],
  macKeys: ['Backspace', 'Delete'],
  label: (ctx) => (ctx.selection.isMultiple ? `Delete ${ctx.selection.size} Objects` : 'Delete'),
  writesScene: true,
  can: (ctx) => ctx.selection.can('delete'),
  run: (ctx) => deleteSelection(ctx.services.documents, ctx.services.notifications, ctx.selection),
});

/**
 * Hide or show what the context names.
 *
 * One entity, because that is the gesture that exists: the hierarchy's eye
 * button acts on its own row. Hiding a whole selection would need a single
 * `mutate` over all of it — looping `setEntityVisible` would write one undo
 * entry per object — and there is no caller asking for it yet.
 *
 * A capability rather than a bare existence check, even though `toggleVisible`
 * is denied to nothing today: the answer belongs to `capabilitiesOf`, and
 * asking it here is what keeps a future denial from having to find this line.
 */
export const toggleVisibility = defineCommand({
  id: fixedId('command', 'toggleVisibility'),
  label: (ctx) => (visibleIn(ctx) ? 'Hide' : 'Show'),
  writesScene: true,
  can: (ctx) => ctx.selection.isSingle && ctx.selection.can('toggleVisible'),
  run: (ctx) => {
    const id = ctx.selection.primary;
    if (id !== null) setEntityVisible(ctx.services.documents, ctx.registries, id, !visibleIn(ctx));
  },
});

export const group = defineCommand({
  id: fixedId('command', 'group'),
  keys: ['Mod+G'],
  label: () => 'Group Selection',
  writesScene: true,
  can: (ctx) => ctx.selection.can('group'),
  run: (ctx) => {
    groupSelection(ctx.services.documents, ctx.selection);
  },
});

/**
 * Renaming asks a view to put a row into edit mode, because only a view has
 * rows — and it does it by writing the ui service's `renaming`, which is the state
 * "this entity is being renamed" rather than a message to a particular panel.
 *
 * It used to call a mutable module slot filled by `setRenameHandler`, which
 * **nothing ever called**: the slot stayed `undefined` and `run` did nothing
 * at all, while the hierarchy set its own local state behind the registry's
 * back. Two ways to start a rename, one of them dead — the exact shape this
 * layer exists to remove.
 *
 * `ctx.selection`, not the window's selection: the row that was
 * right-clicked is not always the one that is selected, and reading the
 * window's directly was how this ignored the context it was handed.
 */
export const rename = defineCommand({
  id: fixedId('command', 'rename'),
  label: () => 'Rename',
  // It writes nothing itself, but it opens a row's name, and the only end of
  // that field is a scene write: opened during Play, its Enter would be
  // refused after the typing.
  writesScene: true,
  can: (ctx) => !ctx.selection.isMultiple && ctx.selection.can('rename'),
  run: (ctx) => {
    const id = ctx.selection.primary;
    if (id !== null) ctx.services.ui.beginRename(id);
  },
});

/**
 * An empty entity where the view is pointed: Add's first row.
 *
 * three calls this a Group; Unity calls it an Empty. Both names are in the
 * label because someone who wants a group looks for the word "group", and one
 * that only said "Empty" reads as "there is no group in this editor".
 */
export const addEmpty = defineCommand({
  id: fixedId('command', 'addEmpty'),
  label: () => 'Empty (Group)',
  writesScene: true,
  can: () => true,
  run: (ctx) => void addEntityInView(ctx.registries, ctx.services, createEntity('Empty')),
});

export const EDIT_COMMANDS: readonly Command[] = [
  undo,
  redo,
  save,
  openCommandPalette,
  duplicate,
  deleteSelected,
  toggleVisibility,
  group,
  rename,
  addEmpty,
];
