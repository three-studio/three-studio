import type { Command, EditorContext } from '../commands/command';
import { STOP_TO_EDIT } from '../state/sceneLock';
import type { MenuItem } from '@three-studio/ui';

/**
 * A menu row from a command: its label, its key, its verdict, its state and its body.
 *
 * The menu bar, the Add menu and the hierarchy's context menu each wrote these
 * four fields by hand, from the same registry: three copies of one translation,
 * and the Add menu's asked the command three times over, with no context, at
 * three different moments. Every menu row that runs a command is built here now.
 *
 * The context is read once, by the caller, and serves the label, the verdict and
 * the body, so a row cannot say one thing and do another. A caller acting on the
 * selection as it stands passes `currentContext()`, which is what the menu bar
 * builds in the same render.
 *
 * A `MenuItem` rather than a `MenuEntry`, so a caller can spread it and add what
 * only the caller knows, such as a scene row's `key` and `detail`.
 */
export function commandEntry(command: Command, context: EditorContext): MenuItem {
  return {
    label: command.label(context),
    // The table's, not typed in here. `${modKey}Z` used to be written once in
    // the menu bar and once in the hierarchy, beside a third spelling in
    // `useShortcuts` that actually decided.
    shortcut: context.services.shortcuts.hint(command.id),
    disabled: !command.can(context),
    // Why a row is greyed when it is greyed only because the game runs: a menu
    // of greyed edits during Play otherwise reads as an editor that broke.
    detail: command.waitsForStop(context) ? STOP_TO_EDIT : undefined,
    // Only on a command that toggles a state; any other row leaves it out.
    ...(command.checked === undefined ? {} : { checked: command.checked(context) }),
    onSelect: () => command.run(context),
  };
}
