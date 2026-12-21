import { fixedId, shortcutsBindings } from '@three-studio/core';
import type { Platform } from '@three-studio/host-api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isFunctionKey, type ShortcutsService } from '../src/services/shortcuts';
import { KEPT_FROM_THE_GAME, SPACE_KEY, shortcutsApply } from '../src/shell/useShortcuts';
import { builtInRegistries } from './registries';
import { testHost, testServices } from './services';
import { deleteSelected, duplicate, openCommandPalette, redo, save, undo } from '../src/commands/editCommands';
import { stepFrame, stop, togglePause } from '../src/commands/playCommands';
import { newScene } from '../src/commands/sceneFileCommands';

/** A window's key table on a platform, its host answering with `answers`. */
const shortcutsOn = (platform: Platform, answers: Readonly<Record<string, unknown>> = {}): ShortcutsService =>
  testServices({ host: testHost(answers, { platform }).bridge }).shortcuts;

/** A window whose author's settings hold these overrides, read as the root reads them. */
async function loaded(platform: Platform, bindings: Readonly<Record<string, string | null>>): Promise<ShortcutsService> {
  const services = testServices({
    host: testHost({ 'settings:application': { [shortcutsBindings.id]: bindings } }, { platform }).bridge,
  });
  await services.settings.load();
  return services.shortcuts;
}

/*
 * Most of these run on Windows: Ctrl rather than Cmd, Del rather than `⌫`. It is
 * the platform nobody develops on, which makes it the one worth pinning; the
 * Mac's differences have their own test below.
 */
const windows = shortcutsOn('win32');

/** A key press, as the handler sees one, with Ctrl for the modifier. */
const press = (key: string, options: { mod?: boolean; shift?: boolean } = {}) => ({
  key,
  shiftKey: options.shift ?? false,
  metaKey: false,
  ctrlKey: options.mod ?? false,
});

/*
 * Modifier shortcuts are resolved from the character a key produces, not from
 * its physical position. Matching on `event.code` shipped a bug where Cmd+Z did
 * nothing on an AZERTY keyboard, because the key labelled Z reports `KeyW`.
 */
describe('resolving a key to a command', () => {
  const commandFor = (key: string, options?: { mod?: boolean; shift?: boolean }) => {
    const binding = windows.bindingOf(press(key, options));
    return binding === null ? null : windows.commandForBinding(binding);
  };

  it('maps the documented shortcuts', () => {
    expect(commandFor('z', { mod: true })).toBe('undo');
    expect(commandFor('z', { mod: true, shift: true })).toBe('redo');
    expect(commandFor('y', { mod: true })).toBe('redo');
    expect(commandFor('d', { mod: true })).toBe('duplicate');
    expect(commandFor('s', { mod: true })).toBe('save');
    // Two keys for one gesture, which is why the table is keyed by binding.
    expect(commandFor('Delete')).toBe('delete');
    expect(commandFor('Backspace')).toBe('delete');
  });

  it('is case-insensitive, since Shift+Z reports an uppercase key', () => {
    expect(commandFor('Z', { mod: true, shift: true })).toBe('redo');
    expect(commandFor('S', { mod: true })).toBe('save');
  });

  it('stops a test on Shift+Escape, and leaves plain Escape to the rest', () => {
    // Unreal's stop is Esc; here it is Shift+Esc, so the game keeps Esc. Plain
    // Escape is no binding: it closes what is on top, then clears the selection.
    expect(commandFor('Escape', { shift: true })).toBe('stop');
    expect(windows.bindingOf(press('Escape'))).toBeNull();
  });

  it('ignores keys with no command, and bare letters entirely', () => {
    expect(commandFor('q', { mod: true })).toBeNull();
    expect(commandFor('Escape')).toBeNull();
    // A bare letter is a tool key, matched on physical position elsewhere and
    // deliberately not in this table.
    expect(windows.bindingOf(press('d'))).toBeNull();
  });

  it('reads a function key bare, with Shift as a key of its own, and with the modifier', () => {
    // A function key types no character, so Shift cannot be folded into it the
    // way it is into a letter: Shift+F9 is a key of its own, as Shift+Escape is.
    expect(windows.bindingOf(press('F9'))).toBe('F9');
    expect(windows.bindingOf(press('F10'))).toBe('F10');
    expect(windows.bindingOf(press('F9', { shift: true }))).toBe('Shift+F9');
    expect(windows.bindingOf(press('F9', { mod: true }))).toBe('Mod+F9');
    // F with Shift is a letter, not a function key.
    expect(windows.bindingOf(press('F', { shift: true }))).toBeNull();
  });

  it('pauses on F9 and steps on F10, Godot’s keys', () => {
    expect(windows.commandForBinding('F9')).toBe('togglePause');
    expect(windows.commandForBinding('F10')).toBe('stepFrame');
    expect(windows.bindingForCommand(togglePause.id)).toBe('F9');
    expect(windows.bindingForCommand(stepFrame.id)).toBe('F10');
  });

  it('knows a function key, whatever holds it', () => {
    for (const binding of ['F1', 'F24', 'Shift+F9', 'Mod+F9']) expect(isFunctionKey(binding), binding).toBe(true);
    for (const binding of ['F', 'F25', 'F0', 'Mod+F', 'Shift+Escape', 'Delete']) {
      expect(isFunctionKey(binding), binding).toBe(false);
    }
  });
});

describe('remapping', () => {
  it("lays the author's choice over the product's", async () => {
    const shortcuts = await loaded('win32', { 'Mod+K': 'save' });
    expect(shortcuts.commandForBinding('Mod+K')).toBe('save');
    // The default is still there: an override adds to the table, it does not
    // replace it.
    expect(shortcuts.commandForBinding('Mod+S')).toBe('save');
  });

  it('frees a key with `null`, which is the only way to take one back', async () => {
    const shortcuts = await loaded('win32', { 'Mod+S': null });
    expect(shortcuts.commandForBinding('Mod+S')).toBeNull();
  });

  it('drops a binding naming a command this build does not have', async () => {
    // The file is hand-edited today, and a typo must cost the rebinding rather
    // than throw inside a keydown handler — nor answer to a name every object
    // has. A key that had a default keeps it.
    const shortcuts = await loaded('win32', { 'Mod+K': 'summonADragon', 'Mod+J': 'toString', 'Mod+Z': 'summonADragon' });
    expect(shortcuts.commandForBinding('Mod+K')).toBeNull();
    expect(shortcuts.commandForBinding('Mod+J')).toBeNull();
    expect(shortcuts.commandForBinding('Mod+Z')).toBe('undo');
  });

  it('follows the setting as it changes, here or in another window, the menus with it', async () => {
    // The main process's settings, as it holds them between windows.
    let held: unknown = {};
    const services = testServices({
      host: testHost(
        {
          'settings:application': () => held,
          'settings:setApplication': (change: unknown) => (held = change),
        },
        { platform: 'win32' },
      ).bridge,
    });
    await services.settings.load();
    expect(services.shortcuts.hint(save.id)).toBe('Ctrl+S');

    await services.settings.setApplication({ [shortcutsBindings.id]: { 'Mod+K': save.id, 'Mod+S': null } });

    expect(services.shortcuts.commandForBinding('Mod+K')).toBe('save');
    expect(services.shortcuts.commandForBinding('Mod+S')).toBeNull();
    expect(services.shortcuts.hint(save.id)).toBe('Ctrl+K');
  });
});

describe('what a menu shows', () => {
  it('formats a binding the way the platform writes it', () => {
    expect(windows.format('Mod+Z')).toBe('Ctrl+Z');
    expect(windows.format('Mod+Shift+Z')).toBe('Ctrl+Shift+Z');
    // Spelled out, since the Viewport's capture hint prints it inside a sentence.
    expect(windows.format('Shift+Escape')).toBe('Shift+Esc');
    expect(windows.bindingForCommand(stop.id)).toBe('Shift+Escape');
    // As the key is engraved.
    expect(windows.format('F9')).toBe('F9');
    expect(windows.format('Shift+F9')).toBe('Shift+F9');
  });

  it('finds the key for a command, so no menu types one by hand', () => {
    expect(windows.bindingForCommand(undo.id)).toBe('Mod+Z');
    expect(windows.bindingForCommand(duplicate.id)).toBe('Mod+D');
    // A command with no key: the menu shows no hint rather than an empty one.
    expect(windows.bindingForCommand(newScene.id)).toBeNull();
    expect(windows.hint(newScene.id)).toBeUndefined();
  });

  /*
   * Two keys delete, and the first is the one shown. Off a Mac that is Del; on
   * one it is `⌫`, because a Mac keyboard's delete key is Backspace. The menus
   * each used to carry their own `isMac ? '⌫' : 'Del'`, and the order was read
   * from a bridge no test had, so only the Windows half was ever checked.
   */
  it('shows Backspace first on a Mac, and Delete first elsewhere', () => {
    const mac = shortcutsOn('darwin');
    expect(mac.bindingForCommand(deleteSelected.id)).toBe('Backspace');
    expect(mac.hint(deleteSelected.id)).toBe('⌫');
    expect(windows.bindingForCommand(deleteSelected.id)).toBe('Delete');
    expect(windows.hint(deleteSelected.id)).toBe('Del');
  });

  it('takes Cmd for the modifier on a Mac, and Ctrl elsewhere', () => {
    const mac = shortcutsOn('darwin');
    expect(mac.hint(undo.id)).toBe('⌘Z');
    expect(mac.hint(redo.id)).toBe('⌘⇧Z');
    expect(mac.bindingOf({ key: 'z', shiftKey: false, metaKey: true, ctrlKey: false })).toBe('Mod+Z');
    // Ctrl+Z on a Mac is no shortcut of the editor's.
    expect(mac.bindingOf(press('z', { mod: true }))).toBeNull();
    expect(windows.bindingOf({ key: 'z', shiftKey: false, metaKey: true, ctrlKey: false })).toBeNull();
  });
});

/*
 * The tool keys and X match by position, so the letter a tooltip prints for them
 * has to be the one engraved at that position on the keyboard in use — not the
 * US name of the position, which sent an AZERTY user to Q for Select.
 */
describe('naming a key by its place', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** A window on a keyboard typing `layout` at each position, read as the root reads it. */
  async function onKeyboard(layout: ReadonlyMap<string, string>): Promise<ShortcutsService> {
    vi.stubGlobal('navigator', { keyboard: { getLayoutMap: async () => layout } });
    const shortcuts = shortcutsOn('win32');
    await shortcuts.load();
    return shortcuts;
  }

  /** What an AZERTY keyboard types at the positions the editor listens to. */
  const AZERTY = new Map([
    ['KeyQ', 'a'],
    ['KeyW', 'z'],
    ['KeyE', 'e'],
    ['KeyR', 'r'],
    ['KeyX', 'x'],
  ]);

  it('says the US letter while the layout is unknown', () => {
    expect(windows.positionalKeyLabel('KeyQ')).toBe('Q');
    expect(windows.positionalKeyLabel(SPACE_KEY)).toBe('X');
  });

  it('says the letter the keyboard in use engraves there', async () => {
    const shortcuts = await onKeyboard(AZERTY);
    const tools = Object.fromEntries(
      builtInRegistries()
        .tools.values()
        .map(({ id, key }) => [id, key === undefined ? undefined : shortcuts.positionalKeyLabel(key)]),
    );
    expect(tools).toEqual({ select: 'A', translate: 'Z', rotate: 'E', scale: 'R' });
    expect(shortcuts.positionalKeyLabel(SPACE_KEY)).toBe('X');
  });

  it('falls back to the US letter for a position the layout leaves out', async () => {
    const shortcuts = await onKeyboard(new Map([['KeyQ', 'a'], ['KeyW', '']]));
    expect(shortcuts.positionalKeyLabel('KeyW')).toBe('W');
    expect(shortcuts.positionalKeyLabel('KeyE')).toBe('E');
  });
});

/*
 * Whether a shortcut is the editor's to act on. Two questions rather than one,
 * because the single question that used to be asked — "is the user typing" —
 * let Cmd+Z through an open dialog and undid an edit in the scene behind it.
 */
describe('shortcutsApply', () => {
  const editor = (typing: boolean, covered: boolean) => ({ typing, covered, gameHasKeys: false });

  it('acts when the editor has the window to itself', () => {
    expect(shortcutsApply(editor(false, false), undo.id)).toBe(true);
    // A tool key, X or Esc: no command, the same answer.
    expect(shortcutsApply(editor(false, false), null)).toBe(true);
  });

  it('stands aside for a text field, with nothing open', () => {
    // Renaming an entity in the Inspector: Delete has to delete a character.
    expect(shortcutsApply(editor(true, false), deleteSelected.id)).toBe(false);
    expect(shortcutsApply(editor(true, false), null)).toBe(false);
  });

  it('stands aside for a surface on top, even with no text field under the key', () => {
    // The reported bug. Tweakpane commits a field and hands focus back to the
    // body, so the next Cmd+Z had no input under it — and a button in a dialog
    // never was one.
    expect(shortcutsApply(editor(false, true), undo.id)).toBe(false);
    expect(shortcutsApply(editor(false, true), null)).toBe(false);
  });

  it('needs both to be clear, not either', () => {
    expect(shortcutsApply(editor(true, true), undo.id)).toBe(false);
    expect(shortcutsApply(editor(true, true), null)).toBe(false);
  });

  it('is silent while the game has the keyboard, but for Stop, Pause and Step', () => {
    // A key typed into the game is the game's: no tool key, no X, no Esc
    // emptying the selection, no Delete answered by the scene lock's toast.
    // Stop, Pause and Step drive the game rather than the scene, so the editor
    // keeps them, typing and covered or not.
    for (const typing of [false, true]) {
      for (const covered of [false, true]) {
        const game = { typing, covered, gameHasKeys: true };
        for (const { id } of [stop, togglePause, stepFrame]) expect(shortcutsApply(game, id), id).toBe(true);
        for (const { id } of [deleteSelected, undo, save, openCommandPalette]) {
          expect(shortcutsApply(game, id), id).toBe(false);
        }
        expect(shortcutsApply(game, null)).toBe(false);
      }
    }
  });

  it('keeps three commands from the game, by command, so a key rebound moves with them', () => {
    expect([...KEPT_FROM_THE_GAME].sort()).toEqual(['stepFrame', 'stop', 'togglePause']);
  });
});

/*
 * A tool's key is a position, declared with the tool: beside the binding
 * table, never in it, and refused at the window's start when it cannot work.
 */
describe('the tools’ keys', () => {
  it('pick the kernel’s four on Q, W, E and R, by position', () => {
    const { shortcuts } = testServices();
    expect(['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT'].map((code) => shortcuts.toolForKey(code))).toEqual([
      'select',
      'translate',
      'rotate',
      'scale',
      null,
    ]);
  });

  /** The kernel's registries with one more tool on `key`. */
  const withToolOn = (key: string) => {
    const registries = builtInRegistries();
    registries.tools.register({
      id: fixedId('viewportTool', 'test.clash'),
      label: 'Clash',
      icon: () => null,
      key,
      activate: () => ({}),
    });
    return registries;
  };

  it('refuse the window when two tools claim one, naming both', () => {
    expect(() => testServices({ registries: withToolOn('KeyQ') })).toThrow(
      'The key "KeyQ" is claimed by both the tools "select" and "test.clash".',
    );
  });

  it('refuse the window on X and F, which the kernel keeps, and on a key that is no letter or digit', () => {
    expect(() => testServices({ registries: withToolOn('KeyX') })).toThrow('which is the handle space\'s');
    expect(() => testServices({ registries: withToolOn('KeyF') })).toThrow('which is framing the selection\'s');
    expect(() => testServices({ registries: withToolOn('Space') })).toThrow(
      'The tool "test.clash" declares the key "Space", which is no letter or digit key.',
    );
  });
});
