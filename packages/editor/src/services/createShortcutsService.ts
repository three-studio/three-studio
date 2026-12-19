import { emptyShortcutPreferences, isCommandId, type CommandId } from '@three-studio/core';
import type { StudioBridge } from '@three-studio/host-api';
import { platformKeys } from '../platform';
import {
  bindingOf,
  defaultBindings,
  formatBinding,
  toolKeyTable,
  type CommandKeys,
  type ToolKey,
  type ShortcutBinding,
  type ShortcutsService,
} from './shortcuts';

/** The Keyboard API's one call, which the DOM's types do not carry. */
interface KeyboardLayoutSource {
  getLayoutMap(): Promise<ReadonlyMap<string, string>>;
}

declare global {
  interface Navigator {
    /** Chromium's, in a secure context; absent elsewhere. */
    readonly keyboard?: KeyboardLayoutSource;
  }
}

/**
 * The window's key bindings, on the platform the host names, from the keys the
 * registered commands declare.
 *
 * Plain fields rather than a store: nothing re-renders on them, they are read
 * inside a `keydown` handler, and they change once a session at most. `load`
 * fills them before the first render.
 */
export function createShortcutsService(
  host: StudioBridge,
  commands: readonly CommandKeys[],
  tools: readonly ToolKey[],
): ShortcutsService {
  const keys = platformKeys(host.platform);
  const defaults = defaultBindings(commands, keys.isMac);
  const toolKeys = toolKeyTable(tools);
  const known: ReadonlySet<CommandId> = new Set(commands.map((command) => command.id));
  /**
   * The author's overrides as the file holds them, an entry naming a command
   * this build lacks included: written back as found, so a module absent today
   * finds its key again when it returns.
   */
  let overrides: Readonly<Record<ShortcutBinding, string | null>> = {};
  /** Every binding in force: the defaults, with the author's laid over them. */
  let table: ReadonlyMap<ShortcutBinding, CommandId | null> = defaults;
  /**
   * What each key position types on the keyboard in use, keyed by
   * `event.code`; `null` while unknown.
   *
   * The tool keys and X match on `event.code` — a key's place, named after the
   * letter a US keyboard prints there — so that they stay under the same
   * fingers on every layout (`useShortcuts`). Printing that name was right on a
   * US keyboard only: on AZERTY the Select tool's key is engraved A, and a
   * tooltip saying Q sent the author to a key that does nothing.
   */
  let layout: ReadonlyMap<string, string> | null = null;

  /**
   * Lays the overrides over the defaults. One naming no command this build has
   * is dropped, and the key keeps its default: the file is hand-edited today,
   * and a typo must cost nothing worse than the rebinding, never a crash inside
   * a `keydown` handler nor a key answering to a name every object has.
   */
  const lay = (): void => {
    const next = new Map<ShortcutBinding, CommandId | null>(defaults);
    for (const [binding, command] of Object.entries(overrides)) {
      if (command === null) next.set(binding, null);
      else if (isCommandId(command) && known.has(command)) next.set(binding, command);
    }
    table = next;
  };

  /**
   * Reads what each key types on the keyboard in use, beside the bindings, so
   * the first tooltip already says the right letter.
   *
   * Chromium answers in a secure context, which the dev server and a `file:`
   * page both are. Anything else — a browser without the API, a refusal —
   * leaves the US names, which are right on a US keyboard.
   */
  const loadKeyboardLayout = async (): Promise<void> => {
    const keyboard = navigator.keyboard;
    if (keyboard === undefined) return;
    try {
      layout = await keyboard.getLayoutMap();
    } catch {
      // The US names stay.
    }
  };

  const bindingForCommand = (command: CommandId): ShortcutBinding | null => {
    for (const [binding, bound] of table) {
      if (bound === command) return binding;
    }
    return null;
  };

  return {
    keys,

    load: async () => {
      // Failure on either side leaves the product's own defaults, which is why
      // neither waits for the other.
      await Promise.allSettled([
        host.preferences.loadShortcuts().then((preferences) => {
          overrides = preferences.bindings;
          lay();
        }),
        loadKeyboardLayout(),
      ]);
    },

    rebind: async (binding, command) => {
      overrides = { ...overrides, [binding]: command };
      lay();
      await host.preferences.saveShortcuts({ ...emptyShortcutPreferences(), bindings: overrides });
    },

    bindingOf: (event) => bindingOf(keys, event),

    commandForBinding: (binding) => table.get(binding) ?? null,

    bindingForCommand,

    format: (binding) => formatBinding(keys, binding),

    hint: (command) => {
      const binding = bindingForCommand(command);
      return binding === null ? undefined : formatBinding(keys, binding);
    },

    toolForKey: (code) => toolKeys.get(code) ?? null,

    positionalKeyLabel: (code) => {
      const typed = layout?.get(code);
      if (typed !== undefined && typed.length === 1) return typed.toUpperCase();
      return code.startsWith('Key') ? code.slice('Key'.length) : code;
    },
  };
}
