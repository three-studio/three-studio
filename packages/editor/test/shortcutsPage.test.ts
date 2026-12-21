import { shortcutsBindings, type SettingsJson } from '@three-studio/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { duplicate, redo, undo } from '../src/commands/editCommands';
import { RegistriesContext } from '../src/registriesContext';
import { ServicesContext } from '../src/servicesContext';
import { saveSettings } from '../src/services/settings';
import { defaultBindings, shortcutTable } from '../src/services/shortcuts';
import { draftOf } from '../src/settings/draft';
import { ShortcutsPage, keysOf, pressOf, withKey, withReset, withoutKey } from '../src/settings/drawers/ShortcutsPage';
import { builtInRegistries } from './registries';
import { testHost, testServices } from './services';

/*
 * The Shortcuts page edits `shortcuts.bindings` in the view's draft: a key
 * added, taken, removed or reset is an override laid over the commands' own
 * keys, and the window's keys move only when the draft is saved.
 */

const registries = builtInRegistries();
const commands = registries.commands.values();
const defaults = defaultBindings(commands, false);
const tableOf = (overrides: Parameters<typeof withKey>[0]) => shortcutTable(commands, false, overrides);

const press = (key: string, options: { mod?: boolean; shift?: boolean } = {}) => ({
  key,
  shiftKey: options.shift ?? false,
  metaKey: false,
  ctrlKey: options.mod ?? false,
});

describe('a command’s keys under the draft', () => {
  it('gain a key pressed for it', () => {
    const overrides = withKey({}, defaults, 'Mod+J', duplicate.id);
    expect(overrides).toEqual({ 'Mod+J': duplicate.id });
    expect(keysOf(tableOf(overrides), duplicate.id)).toEqual(['Mod+D', 'Mod+J']);
  });

  it('take a key another command runs, and free it there', () => {
    const overrides = withKey({}, defaults, 'Mod+Z', duplicate.id);
    const table = tableOf(overrides);
    expect(keysOf(table, duplicate.id)).toContain('Mod+Z');
    expect(keysOf(table, undo.id)).not.toContain('Mod+Z');
  });

  it('lose a default removed, which writes null, and an override removed, which is dropped', () => {
    const silenced = withoutKey({}, defaults, 'Mod+D');
    expect(silenced).toEqual({ 'Mod+D': null });
    expect(keysOf(tableOf(silenced), duplicate.id)).toEqual([]);

    expect(withoutKey({ 'Mod+J': duplicate.id }, defaults, 'Mod+J')).toEqual({});
  });

  it('leave no override for a default put back', () => {
    expect(withKey({ 'Mod+D': null }, defaults, 'Mod+D', duplicate.id)).toEqual({});
  });

  it('go back to the command’s own on Reset, every other command’s override kept', () => {
    const overrides = { 'Mod+D': null, 'Mod+J': duplicate.id, 'Mod+Y': undo.id, 'Mod+K': redo.id };
    // Mod+Y is redo's default, taken by undo: Reset on redo gives it back.
    expect(withReset(overrides, defaults, duplicate.id)).toEqual({ 'Mod+Y': undo.id, 'Mod+K': redo.id });
    expect(withReset(overrides, defaults, redo.id)).toEqual({ 'Mod+D': null, 'Mod+J': duplicate.id });
  });
});

describe('a press while a command waits for its key', () => {
  const shortcuts = testServices({ registries, host: testHost({}, { platform: 'win32' }).bridge }).shortcuts;

  it('is taken when a binding names it', () => {
    expect(pressOf(shortcuts, press('j', { mod: true }))).toEqual({ kind: 'key', binding: 'Mod+J' });
    expect(pressOf(shortcuts, press('F5', { shift: true }))).toEqual({ kind: 'key', binding: 'Shift+F5' });
  });

  it('is not taken when no binding names it, and Escape cancels', () => {
    expect(pressOf(shortcuts, press('j'))).toBeNull();
    expect(pressOf(shortcuts, press('Shift', { shift: true }))).toBeNull();
    expect(pressOf(shortcuts, press('Escape'))).toEqual({ kind: 'cancel' });
    expect(pressOf(shortcuts, press('Escape', { shift: true }))).toEqual({ kind: 'key', binding: 'Shift+Escape' });
  });
});

describe('the page', () => {
  it('lists every command with its keys, then the tools with their engraved keys, none editable', () => {
    const services = testServices({ registries, host: testHost({}, { platform: 'win32' }).bridge });
    const markup = renderToStaticMarkup(
      createElement(
        RegistriesContext.Provider,
        { value: registries },
        createElement(
          ServicesContext.Provider,
          { value: services },
          createElement(ShortcutsPage, { value: { 'Mod+J': duplicate.id }, onChange: () => undefined, problem: null }),
        ),
      ),
    );
    expect(markup).toContain('Duplicate');
    expect(markup).toContain('Ctrl+D');
    expect(markup).toContain('Ctrl+J');

    const tools = markup.slice(markup.indexOf('Tools'));
    for (const tool of registries.tools.values()) expect(tools).toContain(tool.label);
    expect(tools).toContain('>Q<');
    expect(tools).toContain('by position');
    expect(tools).not.toContain('<button');
  });

  it('changes the window’s keys at Save, and not before', async () => {
    const host = testHost({ 'settings:setApplication': (change: SettingsJson) => change }, { platform: 'win32' });
    const services = testServices({ registries, host: host.bridge });
    const draft = draftOf(services.settings.store.getState()).put(shortcutsBindings, { 'Mod+J': duplicate.id });

    expect(services.shortcuts.commandForBinding('Mod+J')).toBeNull();

    await saveSettings(services, draft.change());
    expect(services.shortcuts.commandForBinding('Mod+J')).toBe(duplicate.id);
  });
});
