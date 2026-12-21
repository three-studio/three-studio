import { checked, checks, nullable, recordDecoder, type Check } from '../decoded';
import { fixedId, isCommandId, type CommandId } from '../ids';
import { SHORTCUTS_CATEGORY } from './categories';
import { defineSetting } from './setting';

const commandId: Check<CommandId> = {
  expected: 'a command id',
  is: isCommandId,
  standIn: fixedId('command', '(refused)'),
};

/**
 * The keys this person rebound, laid over the keys each command declares.
 *
 * Keyed by **binding** — as the editor writes a key press, `Mod+Shift+Z` —,
 * not by command, and that is what lets one command carry several keys: redo
 * answers to both `Mod+Shift+Z` and `Mod+Y`, and a table the other way round
 * would have to make a list of it. A `null` value silences a default without
 * putting anything in its place, which is the only way to free a key that
 * would otherwise still be taken. An entry naming a command this window lacks
 * stays in the setting and out of the window's table, so a module absent
 * today finds its key again when it returns.
 */
export const shortcutsBindings = defineSetting({
  id: fixedId('setting', 'shortcuts.bindings'),
  scope: 'application',
  category: SHORTCUTS_CATEGORY,
  // The Shortcuts page is its drawer: a table of every command, no row.
  field: {
    type: 'custom',
    label: 'Key bindings',
    default: {},
    decode: recordDecoder(checks.string, checked(nullable(commandId))),
  },
});
