import type { CommandId, ViewportToolId } from '@three-studio/core';
import type { PlatformKeys } from '../platform';

/**
 * A binding, written the way it is stored.
 *
 * `Mod` is the platform's primary modifier — Cmd on macOS, Ctrl elsewhere —
 * which is `hasModifier`'s question and not a second one. The key name is the
 * **character the key produces**, upper-cased, never its physical position:
 * matching on `event.code` shipped a bug where Cmd+Z did nothing on AZERTY,
 * because the key labelled Z reports `KeyW`. Users press the key they can read.
 *
 * The viewport keys are the deliberate exception and are not in this table at
 * all — Q/W/E/R for the tools and X for Global/Local match on position, so they
 * stay under the same fingers on every layout, which is what Unity and Blender
 * do. They are also not commands: none of them names a target.
 */
export type ShortcutBinding = string;

/** A key press as the table reads it: structural, so React's events and a test's plain object pass. */
export interface KeyPress {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
}

/**
 * Which key runs which command, as data, and how a key is named on this
 * platform and this keyboard.
 *
 * It used to be three separate spellings of one fact: a `switch` in
 * `useShortcuts` resolving a key to a command, a `shortcut` string on every
 * `Command` that **nothing read at all**, and the hint strings typed by hand
 * into each menu — `${modKey}Z` written once in the menu bar and once in the
 * hierarchy. A remap would have had to find all three, which is why nothing
 * remapped. Now there is one table, and both directions come out of it: the key
 * handler asks binding → command, and a menu asks command → binding and formats
 * it.
 *
 * The defaults are the keys each registered command declares (`keys`,
 * `macKeys`), read once when the window's services are made: the registries are
 * complete by then, and a module's command brings its key the way it brings its
 * label. The table holds no id the registry lacks.
 */
export interface ShortcutsService {
  /** The platform's modifier, from the platform the host says the window runs on. */
  readonly keys: PlatformKeys;
  /**
   * Reads what the keyboard in use types at each key. Called once by the root,
   * before the first render, so the first tooltip already says the right letter.
   * The author's bindings are a setting, followed as it changes.
   */
  load(): Promise<void>;
  /** The binding a key press makes, or `null` for one this layer does not name. */
  bindingOf(event: KeyPress): ShortcutBinding | null;
  /** The command a binding runs — one the registry has —, or `null` for one that runs nothing. */
  commandForBinding(binding: ShortcutBinding): CommandId | null;
  /** The first binding that runs this command, or `null` when none does. */
  bindingForCommand(command: CommandId): ShortcutBinding | null;
  /** A binding as a menu shows it: `⌘⇧Z` on macOS, `Ctrl+Shift+Z` elsewhere. */
  format(binding: ShortcutBinding): string;
  /** What a menu puts beside a command, or `undefined` when it has no key. */
  hint(command: CommandId): string | undefined;
  /**
   * A key named by its place, as its keycap shows it: `KeyQ` is `A` on AZERTY
   * and `Q` on QWERTY, and `Q` while the layout is unknown.
   */
  positionalKeyLabel(code: string): string;
  /**
   * The tool a bare press at this position picks (`KeyboardEvent.code`), or
   * `null`. Beside the binding table and never in it: a tool's key is a place
   * on the keyboard, under the same finger on every layout.
   */
  toolForKey(code: string): ViewportToolId | null;
}

/** F1 to F24, as `KeyboardEvent.key` names them — never a bare F, nor F25. */
const FUNCTION_KEY = /^F([1-9]|1[0-9]|2[0-4])$/;

/**
 * The binding a key press makes, or `null` for one this layer does not name.
 *
 * Shift is part of the binding only alongside the modifier: a bare Shift+D is
 * `D` as far as this is concerned, because the character *is* the shift. Escape
 * has no shifted character, so Shift+Escape is a key of its own, and so is a
 * function key with Shift. Escape alone is not a binding at all: it belongs to
 * whatever is open on top, and then to the selection (`useShortcuts`).
 */
export function bindingOf(keys: PlatformKeys, event: KeyPress): ShortcutBinding | null {
  const key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (keys.hasModifier(event)) return `Mod+${event.shiftKey ? 'Shift+' : ''}${key}`;
  if (key === 'Delete' || key === 'Backspace') return key;
  if (key === 'Escape' && event.shiftKey) return 'Shift+Escape';
  if (FUNCTION_KEY.test(key)) return `${event.shiftKey ? 'Shift+' : ''}${key}`;
  return null;
}

/**
 * Whether `bindingOf` can make this binding. A command's key that fails this is
 * a typo — `Ctrl+K` for `Mod+K`, `Mod+z` for `Mod+Z` — which no press would ever
 * reach: refused when the window starts rather than found missing by hand.
 */
export function isBindingForm(binding: ShortcutBinding): boolean {
  if (binding === 'Delete' || binding === 'Backspace' || binding === 'Shift+Escape') return true;
  if (FUNCTION_KEY.test(binding.startsWith('Shift+') ? binding.slice('Shift+'.length) : binding)) return true;
  if (!binding.startsWith('Mod+')) return false;
  const withoutMod = binding.slice('Mod+'.length);
  const key = withoutMod.startsWith('Shift+') ? withoutMod.slice('Shift+'.length) : withoutMod;
  // A character is upper-cased by `bindingOf`; a named key (`Enter`, `F5`,
  // `ArrowUp`) is as the event names it.
  return key.length === 1 ? key === key.toUpperCase() : /^[A-Z][A-Za-z0-9]*$/.test(key);
}

/** What the tool keys read of a tool: its id and the position it declares. */
export interface ToolKey {
  readonly id: ViewportToolId;
  readonly key?: string;
}

/**
 * Positions no tool may take: the handle space's (`useShortcuts`' X) and the
 * fly camera's framing of the selection (F). A table declared read-only.
 */
const KERNEL_POSITIONS: ReadonlyMap<string, string> = new Map([
  ['KeyX', 'the handle space'],
  ['KeyF', 'framing the selection'],
]);

/**
 * The tools' keys, by position, refused as a registry refuses a taken id: a
 * key two tools claim, one the kernel keeps, or one that is no letter or digit
 * key — the window fails at start, naming them, rather than one tool's key
 * doing nothing.
 */
export function toolKeyTable(tools: readonly ToolKey[]): ReadonlyMap<string, ViewportToolId> {
  const table = new Map<string, ViewportToolId>();
  for (const { id, key } of tools) {
    if (key === undefined) continue;
    if (!/^(Key[A-Z]|Digit[0-9])$/.test(key)) {
      throw new Error(`The tool "${id}" declares the key "${key}", which is no letter or digit key.`);
    }
    const kept = KERNEL_POSITIONS.get(key);
    if (kept !== undefined) throw new Error(`The tool "${id}" declares the key "${key}", which is ${kept}'s.`);
    const taken = table.get(key);
    if (taken !== undefined) throw new Error(`The key "${key}" is claimed by both the tools "${taken}" and "${id}".`);
    table.set(key, id);
  }
  return table;
}

/** What the table reads of a command: its id and the keys it declares. */
export interface CommandKeys {
  readonly id: CommandId;
  readonly keys: readonly ShortcutBinding[];
  readonly macKeys: readonly ShortcutBinding[];
}

/**
 * The keys the commands declare, keyed by binding, in registration order — the
 * first of a command's keys the one a menu shows.
 *
 * Throws on a key two commands claim, or one no press makes, naming the key and
 * the commands: the window fails at start, as a registry refuses a taken id,
 * rather than one of the two silently winning. Both platforms are checked
 * whichever the window runs on, so a clash in a module's `macKeys` is found on
 * the machine of whoever does not use a Mac too.
 */
export function defaultBindings(commands: readonly CommandKeys[], isMac: boolean): ReadonlyMap<ShortcutBinding, CommandId> {
  const mac = new Map<ShortcutBinding, CommandId>();
  const other = new Map<ShortcutBinding, CommandId>();
  const claim = (table: Map<ShortcutBinding, CommandId>, command: CommandId, binding: ShortcutBinding): void => {
    if (!isBindingForm(binding)) {
      throw new Error(`The command "${command}" declares the key "${binding}", which no key press makes.`);
    }
    const taken = table.get(binding);
    if (taken !== undefined) throw new Error(`The key "${binding}" is claimed by both "${taken}" and "${command}".`);
    table.set(binding, command);
  };
  for (const command of commands) {
    for (const binding of command.macKeys) claim(mac, command.id, binding);
    for (const binding of command.keys) claim(other, command.id, binding);
  }
  return isMac ? mac : other;
}

/**
 * Every binding in force: the keys the commands declare, with the author's
 * overrides laid over them (`shortcuts.bindings`). An override naming a
 * command not among `commands` — a module absent today, a typo — is dropped
 * and the key keeps its default: it must cost nothing worse than the
 * rebinding, never a key answering to a name no command has. `null` silences
 * a key. The window's table, and the Shortcuts page's under its draft.
 */
export function shortcutTable(
  commands: readonly CommandKeys[],
  isMac: boolean,
  overrides: Readonly<Record<string, CommandId | null>>,
): ReadonlyMap<ShortcutBinding, CommandId | null> {
  const table = new Map<ShortcutBinding, CommandId | null>(defaultBindings(commands, isMac));
  const known = new Set(commands.map((command) => command.id));
  for (const [binding, command] of Object.entries(overrides)) {
    if (command === null || known.has(command)) table.set(binding, command);
  }
  return table;
}

/** Whether a binding's key is a function key, whatever modifier holds it. */
export function isFunctionKey(binding: ShortcutBinding): boolean {
  return FUNCTION_KEY.test(binding.slice(binding.lastIndexOf('+') + 1));
}

/**
 * A binding as a menu shows it.
 *
 * `⌫` for Backspace because that is what the key is engraved with on a Mac, and
 * what every Mac menu shows for it.
 */
export function formatBinding(keys: PlatformKeys, binding: ShortcutBinding): string {
  if (binding === 'Backspace') return keys.isMac ? '⌫' : 'Backspace';
  if (binding === 'Delete') return keys.isMac ? '⌦' : 'Del';
  const withoutMod = binding.startsWith('Mod+') ? binding.slice('Mod+'.length) : binding;
  const shifted = withoutMod.startsWith('Shift+');
  const key = shifted ? withoutMod.slice('Shift+'.length) : withoutMod;
  // `Esc`, as the key is engraved, rather than the `⎋` glyph: the Viewport's
  // capture hint prints this inside a sentence, where a glyph few people know
  // is a riddle.
  const shown = key === 'Escape' ? 'Esc' : key;
  return `${binding.startsWith('Mod+') ? keys.mod : ''}${shifted ? keys.shift : ''}${shown}`;
}
