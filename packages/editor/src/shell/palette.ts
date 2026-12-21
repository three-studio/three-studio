import type { CommandId } from '@three-studio/core';
import type { EditorContext } from '../commands/command';
import type { EditorRegistries } from '../registries';

/** One row of the command palette: a gesture that can act, in the words of the context it was read in. */
export interface PaletteEntry {
  readonly id: CommandId;
  readonly label: string;
  /** Its key as a menu shows it, or `undefined` when it has none. */
  readonly hint: string | undefined;
  /** Whether the state it toggles is on: marked as a menu checks its row. */
  readonly checked: boolean;
  readonly run: () => void;
}

/**
 * Every registered command that can act in this context, in registration
 * order: the kernel's families in theirs, a module's after them.
 *
 * `can()` decides, exactly as it does for a menu entry. A palette showing twenty
 * greyed rows is a worse palette, and the gestures that need a target — an
 * asset, a scene — answer `false` here on their own, because the context names
 * none.
 */
export function paletteEntries(registries: EditorRegistries, ctx: EditorContext): PaletteEntry[] {
  return registries.commands
    .values()
    .filter((command) => command.can(ctx))
    .map((command) => ({
      id: command.id,
      label: command.label(ctx),
      hint: ctx.services.shortcuts.hint(command.id),
      checked: command.checked?.(ctx) ?? false,
      run: () => command.run(ctx),
    }));
}
