import { emptyShortcutPreferences } from '@three-studio/core';
import type { StudioBridge } from '@three-studio/host-api';
import { isCommandId, type CommandId } from '../commands/registry';
import { platformKeys } from '../platform';
import { bindingOf, formatBinding, type ShortcutBinding, type ShortcutsService } from './shortcuts';

/**
 * What the product binds out of the box.
 *
 * Keyed by binding so one command can answer to several keys — redo takes both
 * `Mod+Shift+Z` and `Mod+Y`, and delete both `Delete` and `Backspace`.
 */
function defaultBindings(isMac: boolean): Readonly<Record<ShortcutBinding, CommandId>> {
  return {
    'Mod+Z': 'undo',
    'Mod+Shift+Z': 'redo',
    'Mod+Y': 'redo',
    'Mod+D': 'duplicate',
    'Mod+G': 'group',
    'Mod+S': 'save',
    // What VS Code, Unity and Blender all put it on. `Mod+P` alone is "go to
    // file" in most of them, and this project has no files to go to.
    'Mod+Shift+P': 'openCommandPalette',
    /*
     * Ends a test, in the Viewport or full screen. Unreal stops Play on Esc,
     * and teams whose games use Esc for a menu move it to Shift+Esc, as Lyra
     * does. That is the key here from the start: plain Esc frees the mouse in the
     * panel, and in full screen it is the game's.
     */
    'Shift+Escape': 'stop',
    /*
     * Pause and Step, on Godot's keys. On a Mac keyboard F9 and F10 are media keys
     * unless fn is held or the system's setting gives the function keys back — as
     * for VS Code's F9 and F10 — and the tooltips name them as engraved.
     */
    F9: 'togglePause',
    F10: 'stepFrame',
    /*
     * Both keys delete, and their order is not cosmetic: `bindingForCommand`
     * returns the first, and that is the one a menu draws. A Mac keyboard's
     * delete key *is* Backspace and every Mac menu shows `⌫` for it; a PC has a
     * separate Del and shows that. The menus used to say this as
     * `isMac ? '⌫' : 'Del'` written into each of them by hand.
     */
    ...(isMac
      ? { Backspace: 'delete', Delete: 'delete' }
      : { Delete: 'delete', Backspace: 'delete' }),
  };
}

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
 * The window's key bindings, on the platform the host names.
 *
 * Plain fields rather than a store: nothing re-renders on them, they are read
 * inside a `keydown` handler, and they change once a session at most. `load`
 * fills them before the first render.
 */
export function createShortcutsService(host: StudioBridge): ShortcutsService {
  const keys = platformKeys(host.platform);
  const defaults = defaultBindings(keys.isMac);
  /** The author's overrides, laid over the defaults. */
  let overrides: Readonly<Record<ShortcutBinding, string | null>> = {};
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

  /** Every binding in force: the defaults, with the author's laid over them. */
  const effective = (): Record<ShortcutBinding, string | null> => ({ ...defaults, ...overrides });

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

  const bindingForCommand = (command: string): ShortcutBinding | null => {
    for (const [binding, bound] of Object.entries(effective())) {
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
        }),
        loadKeyboardLayout(),
      ]);
    },

    rebind: async (binding, command) => {
      overrides = { ...overrides, [binding]: command };
      await host.preferences.saveShortcuts({ ...emptyShortcutPreferences(), bindings: overrides });
    },

    bindingOf: (event) => bindingOf(keys, event),

    /*
     * An override naming a command this build does not have is dropped rather
     * than trusted: the file is hand-edited today, and a typo must cost a key
     * rather than a crash inside a `keydown` handler.
     */
    commandForBinding: (binding) => {
      const command = effective()[binding];
      return typeof command === 'string' && isCommandId(command) ? command : null;
    },

    bindingForCommand,

    format: (binding) => formatBinding(keys, binding),

    hint: (command) => {
      const binding = bindingForCommand(command);
      return binding === null ? undefined : formatBinding(keys, binding);
    },

    positionalKeyLabel: (code) => {
      const typed = layout?.get(code);
      if (typed !== undefined && typed.length === 1) return typed.toUpperCase();
      return code.startsWith('Key') ? code.slice('Key'.length) : code;
    },
  };
}
