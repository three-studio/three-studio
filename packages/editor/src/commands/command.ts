import type { AssetId, CommandId, EntityId, SceneId } from '@three-studio/core';
import type { RuntimeRegistries } from '@three-studio/runtime';
import { contained } from '../services/contained';
import type { EditorServices } from '../services/services';
import type { ShortcutBinding } from '../services/shortcuts';
import { Selection } from '../state/selection';

/*
 * What a command is, and nothing about which commands exist.
 *
 * Each family declares its gestures in its own module and imports this; the
 * window's registry (`EditorRegistries.commands`) holds them, filled by an
 * `activate`. Nothing here imports a family or the registries, which is the
 * shape `core`'s component registry already has, and the one with no cycle in
 * it — three of those have been paid for on this refactor.
 */

/**
 * What a gesture acts on.
 *
 * Read at the moment it is needed and never kept, which is what stops a command
 * deciding against a stale selection, as the Add menu once did. It can also be
 * *supplied*: the hierarchy's context menu acts on the row that was
 * right-clicked, which is not always what is selected.
 */
export interface EditorContext {
  readonly selection: Selection;
  /**
   * The window's registries: what a gesture decodes, expands and creates with.
   *
   * In the context because a command is a definition, made before any
   * window exists, and has no other way to them: the composition root made
   * them, and nothing holds them in a module.
   */
  readonly registries: RuntimeRegistries;
  /** The window's services, for the same reason: what a gesture shows, asks or reaches beyond the document. */
  readonly services: EditorServices;
  /**
   * The asset a gesture was aimed at, when it was aimed at one.
   *
   * An **id**, not the `AssetEntry` the caller is holding. The context is read
   * at the moment it is needed and never kept, and an entry copied into it would
   * be a copy that can go stale — the manifest is rebuilt after every mutation,
   * and another window can delete the file. The command looks the id up when it
   * runs, which is also what lets `can()` answer "that asset is gone" rather
   * than acting on a row that is no longer there.
   *
   * Absent for every gesture that acts on the selection, which is most of them.
   */
  readonly assetId?: AssetId;
  /**
   * The scene a gesture was aimed at — the Scene menu lists one entry per scene,
   * and each is the same gesture pointed somewhere else.
   *
   * An id for the same reason `assetId` is one, and because the project says so
   * everywhere else: a scene is referred to by the id inside its own document,
   * never by its path or its name.
   *
   * So a shadowed file — one whose id an earlier file already claims — cannot be
   * named this way: the id names the earlier file. The Scene menu builds that
   * file's row itself.
   */
  readonly sceneId?: SceneId;
}

export function currentContext(registries: RuntimeRegistries, services: EditorServices): EditorContext {
  return { selection: services.documents.selection(), registries, services };
}

/** The context for a specific set of ids — a right-click outside the selection. */
export function contextFor(registries: RuntimeRegistries, services: EditorServices, ids: readonly EntityId[]): EditorContext {
  return { selection: Selection.of(ids, services.documents.expanded().scene), registries, services };
}

/** The context for a gesture aimed at one asset — a tile, a row, an Inspector slot. */
export function contextForAsset(registries: RuntimeRegistries, services: EditorServices, assetId: AssetId): EditorContext {
  return { ...currentContext(registries, services), assetId };
}

/** The context for a gesture aimed at one scene — a row of the Scene menu. */
export function contextForScene(registries: RuntimeRegistries, services: EditorServices, sceneId: SceneId): EditorContext {
  return { ...currentContext(registries, services), sceneId };
}

/**
 * A gesture, asked and run against the context its caller read.
 *
 * The context is required. A caller acting on the selection as it stands passes
 * `currentContext()`: read where the gesture is made, by whoever holds what a
 * context is read from, rather than looked up here for a caller that gave none.
 */
export interface Command {
  /**
   * What a menu, a toolbar, a key and the palette name it by. Kernel code that
   * runs a kernel gesture imports the command itself instead: no lookup, and a
   * typo is the compiler's.
   */
  readonly id: CommandId;
  /** A function, because "Undo Move" names the gesture it would take back. */
  label(ctx: EditorContext): string;
  /** Blender's `poll()`, Unreal's `CanEditChange`. */
  can(ctx: EditorContext): boolean;
  run(ctx: EditorContext): void;
  /**
   * Refused only because the game is running: a command that writes the scene,
   * and would act otherwise. A menu says `Stop to edit` beside its greyed row,
   * and `run` says it in the toast — where a command that would not act anyway
   * says nothing, playing or not.
   */
  waitsForStop(ctx: EditorContext): boolean;
  /**
   * Set by a command that toggles a state: whether it is on. A menu checks its
   * row, a toolbar lights its button, the palette marks it — one answer, so the
   * three cannot disagree, as the Scene menu's check and the command's verdict
   * once could, each written in its own words.
   */
  checked?(ctx: EditorContext): boolean;
  /**
   * The keys that run it out of the box, the first the one a menu shows. The
   * window's table is derived from every registered command's, on the host's
   * platform: `macKeys` on macOS, `keys` elsewhere.
   */
  readonly keys: readonly ShortcutBinding[];
  readonly macKeys: readonly ShortcutBinding[];
}

/** What a gesture is declared as, before `run` is wrapped in its own guard. */
interface CommandSpec {
  readonly id: CommandId;
  label: (ctx: EditorContext) => string;
  /**
   * The command writes the scene document, so it waits for Stop: from the press
   * of Play its `can()` refuses before anything is asked or written. Asked here
   * rather than by the document, because some write an asset or open a dialog
   * first — Create Prefab writes the prefab before the scene — and a refusal
   * there would come after that.
   *
   * Optional, against the rule `can` follows: a command that writes nothing has
   * nothing to say about the scene. Forgetting it on one that does is caught
   * twice — by the test that files every command as a writer or not, and by
   * the document, which refuses the write all the same.
   */
  writesScene?: true;
  can: (ctx: EditorContext) => boolean;
  /**
   * May be asynchronous, and most of the gestures still to arrive are: creating
   * a scene asks for a name, deleting one asks for a confirmation, and both then
   * cross to the main process.
   *
   * Nothing awaits it. A command is something a person asked for, and there is
   * no caller in a position to do anything useful with the outcome — so a
   * gesture that can fail **reports its own failure**, the way `sceneFiles`
   * does with `report(cause)`. A rejected promise reaching here would be an
   * unhandled rejection, which is the sign of a gesture that forgot to.
   */
  run: (ctx: EditorContext) => void | Promise<void>;
  /** Whether the state it toggles is on, for a command that toggles one. */
  checked?: (ctx: EditorContext) => boolean;
  /**
   * Its default keys, declared with it rather than in a table of their own: a
   * module's command brings its key the way it brings its label. A clash with
   * another command's, or a key no press can make, fails the window at start,
   * naming both (the shortcuts service).
   */
  keys?: readonly ShortcutBinding[];
  /** Where macOS differs — only the order, so far: Delete's `⌫` comes first there. */
  macKeys?: readonly ShortcutBinding[];
}

/**
 * Declares a gesture.
 *
 * `can` is required rather than optional. An optional guard is a guard somebody
 * forgets, which is the same argument that makes the selection required on a
 * history entry — and forgetting it here is exactly how the menu and the
 * shortcut came to disagree.
 */
export function defineCommand(spec: CommandSpec): Command {
  const locked = (ctx: EditorContext): boolean => spec.writesScene === true && ctx.services.documents.locked();
  /*
   * Every function a command declares is contained here, once, rather than at
   * each of the places that ask it — a menu, a bar, a key, the palette. A label
   * that throws reads as the command's id, a verdict as a refusal, a state as
   * off; said once in the Console. Asked again next time: a command that
   * throws only now and then answers the rest of the time.
   */
  const self = { kind: 'command', id: spec.id } as const;
  const can = (ctx: EditorContext): boolean => contained(ctx.services.console, self, () => spec.can(ctx), false);
  const { checked } = spec;
  const keys = spec.keys ?? [];
  return {
    id: spec.id,
    ...(checked === undefined
      ? {}
      : { checked: (ctx: EditorContext) => contained(ctx.services.console, self, () => checked(ctx), false) }),
    keys,
    macKeys: spec.macKeys ?? keys,
    label: (ctx) => contained(ctx.services.console, self, () => spec.label(ctx), spec.id),
    can: (ctx) => !locked(ctx) && can(ctx),
    waitsForStop: (ctx) => locked(ctx) && can(ctx),
    /**
     * Checked here as well as by the caller.
     *
     * A menu greys an entry and a shortcut ignores a key, but both are ways of
     * *showing* a refusal — the refusal itself belongs to the command. Without
     * this, a fifth caller that forgets to ask puts the divergence back one
     * level down, where nothing would notice.
     *
     * A refusal for the game's sake is said; any other is silent, as it was. A
     * key or a double-click reaching a command that waits for Stop would
     * otherwise do nothing with nothing to say why.
     *
     * A body that throws ends the gesture there, said once. One that rejects
     * later is the unhandled rejection the Console already shows: a gesture
     * reports its own failures (`CommandSpec.run`).
     */
    run: (ctx) => {
      if (!can(ctx)) return;
      if (locked(ctx)) {
        ctx.services.play.refuse();
        return;
      }
      contained(ctx.services.console, self, () => void spec.run(ctx), undefined);
    },
  };
}
