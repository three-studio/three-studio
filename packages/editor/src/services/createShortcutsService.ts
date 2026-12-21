import { shortcutsBindings, type CommandId } from '@three-studio/core';
import type { StudioBridge } from '@three-studio/host-api';
import { platformKeys } from '../platform';
import type { SettingsService, SettingsState } from './settings';
import {
  bindingOf,
  formatBinding,
  shortcutTable,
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
 * registered commands declare and the author's, a setting of Three Studio's.
 *
 * Plain fields rather than a store: nothing re-renders on them, they are read
 * inside a `keydown` handler, and they change when the setting does — a Save
 * of the Shortcuts page, here or in another window. A menu reads its hints
 * when it opens.
 */
export function createShortcutsService(
  host: StudioBridge,
  settings: Pick<SettingsService, 'store'>,
  commands: readonly CommandKeys[],
  tools: readonly ToolKey[],
): ShortcutsService {
  const keys = platformKeys(host.platform);
  const toolKeys = toolKeyTable(tools);
  const tableOf = (state: SettingsState): ReadonlyMap<ShortcutBinding, CommandId | null> =>
    shortcutTable(commands, keys.isMac, state.application.get(shortcutsBindings));
  /** Every binding in force: the defaults, with the author's laid over them. */
  let table = tableOf(settings.store.getState());
  // For the window's life, as the services are.
  settings.store.subscribe((state, before) => {
    if (state.application !== before.application) table = tableOf(state);
  });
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

    load: loadKeyboardLayout,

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
