import { describe, expect, it } from 'vitest';
import type { Decoded } from '../src/decoded';
import { fixedId } from '../src/ids';
import { decodeLayoutPreferences, emptyLayoutPreferences } from '../src/preferences/schema';
import { shortcutsBindings } from '../src/settings/shortcuts';

/*
 * What the host and a window say about the person's preferences, decoded where
 * it arrives: what the stores make reads back as itself, and a wrong value is
 * refused at its path.
 */

const crossed = <T>(value: T): unknown => JSON.parse(JSON.stringify(value));

function faults<T>(decoded: Decoded<T>): string[] {
  return decoded.ok ? [] : decoded.diagnostics.map((fault) => `${fault.path.join('.')}: ${fault.message}`);
}

describe('the preferences', () => {
  it('read back as themselves, a dockview layout kept as found', () => {
    const layouts = {
      ...emptyLayoutPreferences(),
      working: { grid: { root: { type: 'branch' } }, panels: {} },
      templates: [{ id: 't1', name: 'Wide', layout: { anything: [1, 'two'] }, savedAt: 3 }],
    };
    expect(decodeLayoutPreferences(crossed(layouts))).toEqual({ ok: true, value: layouts });
    expect(decodeLayoutPreferences(emptyLayoutPreferences())).toEqual({ ok: true, value: emptyLayoutPreferences() });

    const bindings = { 'Mod+Z': fixedId('command', 'undo'), 'Mod+Y': null };
    expect(shortcutsBindings.decode(crossed(bindings), ['shortcuts.bindings'])).toEqual({ ok: true, value: bindings });
  });

  it('refuse a binding to neither a command nor null, and a template without its name', () => {
    expect(faults(shortcutsBindings.decode({ 'Mod+Z': 3 }, ['shortcuts.bindings']))).toEqual([
      'shortcuts.bindings.Mod+Z: expected a command id or null, found 3',
    ]);
    expect(faults(decodeLayoutPreferences({ working: null, templates: [{ id: 't', layout: {}, savedAt: 1 }] }))).toEqual([
      'templates.0.name: is missing',
    ]);
  });
});
