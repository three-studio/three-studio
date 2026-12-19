import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { activateCore, fixedId } from '@three-studio/core';
import { activateEditor, createEditorRegistries, defineCommand, type EditorRegistries } from '@three-studio/editor';
import { activateRuntime } from '@three-studio/runtime';
import { describe, expect, it } from 'vitest';
import { currentContext } from '../packages/editor/src/commands/command';
import { paletteEntries } from '../packages/editor/src/shell/palette';
import { builtInRegistries } from '../packages/editor/test/registries';
import { testHost, testServices } from '../packages/editor/test/services';
import { activate, ping, probeOf } from './probe/editor';
import { specifiersIn } from './specifiers';

/*
 * What a module adds to the editor, with no kernel edit: the probe in
 * `test/probe/` registers into each contribution point, and each test below
 * reads it back where the kernel's own contributions are read.
 */

/** A window's registries as a root fills them: the kernel's, then the probe's. */
function withProbe(): EditorRegistries {
  const registries = createEditorRegistries();
  activateCore(registries);
  activateRuntime(registries);
  activateEditor(registries);
  activate(registries);
  return registries;
}

/** The kernel's registries with one more command beside them, as a module that clashes would register it. */
function withCommand(keys: readonly string[]): EditorRegistries {
  const registries = createEditorRegistries();
  activateCore(registries);
  activateRuntime(registries);
  activateEditor(registries);
  registries.commands.register(
    defineCommand({ id: fixedId('command', 'test.clash'), label: () => 'Clash', keys, can: () => true, run: () => {} }),
  );
  return registries;
}

describe('the probe', () => {
  it('imports the entry points a module may use, and nothing deeper', () => {
    const source = readFileSync(fileURLToPath(new URL('./probe/editor.ts', import.meta.url)), 'utf8');
    const allowed = ['@three-studio/core', '@three-studio/editor', 'lucide-react', 'react'];
    for (const specifier of specifiersIn(source)) expect(allowed, specifier).toContain(specifier);
  });
});

describe('a module command', () => {
  it('is listed by the palette, after the kernel’s', () => {
    const registries = withProbe();
    const services = testServices({ registries });
    const listed = paletteEntries(registries, currentContext(registries, services)).map((entry) => entry.id);

    const kernel = builtInRegistries();
    const alone = paletteEntries(kernel, currentContext(kernel, testServices({ registries: kernel })));
    expect(listed).toEqual([...alone.map((entry) => entry.id), 'probe.ping']);
  });

  it('runs on the key it declares, through the window’s table, counted in its own state', () => {
    const registries = withProbe();
    const services = testServices({ registries });
    const binding = services.shortcuts.bindingOf({ key: 'F7', shiftKey: false, metaKey: false, ctrlKey: false });
    expect(binding).toBe('F7');

    // What `useShortcuts` does with a press: the binding's command, by id, from the registry.
    const id = binding === null ? null : services.shortcuts.commandForBinding(binding);
    expect(id).toBe('probe.ping');
    const command = id === null ? undefined : registries.commands.get(id);
    command?.run(currentContext(registries, services));

    expect(probeOf(services).pings).toBe(1);
    // The state is the window's: another window's probe has pinged nothing.
    expect(probeOf(testServices({ registries })).pings).toBe(0);
    expect(services.shortcuts.hint(ping.id)).toBe('F7');
  });

  it('is refused by name when its id is taken', () => {
    const registries = withProbe();
    expect(() => registries.commands.register(ping)).toThrow('The command "probe.ping" is already registered.');
  });
});

describe('a module command’s keys', () => {
  it('refuse the window when they claim a kernel key, naming both commands', () => {
    const registries = withCommand(['Mod+Z']);
    expect(() => testServices({ registries })).toThrow('The key "Mod+Z" is claimed by both "undo" and "test.clash".');
  });

  it('refuse the window when they name a key no press makes', () => {
    const registries = withCommand(['Ctrl+K']);
    expect(() => testServices({ registries })).toThrow(
      'The command "test.clash" declares the key "Ctrl+K", which no key press makes.',
    );
  });

  it('are checked on both platforms, whichever the window runs on', () => {
    const registries = createEditorRegistries();
    activateCore(registries);
    activateRuntime(registries);
    activateEditor(registries);
    registries.commands.register(
      defineCommand({
        id: fixedId('command', 'test.macOnly'),
        label: () => 'Mac only',
        keys: ['Mod+K'],
        macKeys: ['Backspace'],
        can: () => true,
        run: () => {},
      }),
    );
    const windows = testHost({}, { platform: 'win32' }).bridge;
    expect(() => testServices({ registries, host: windows })).toThrow(
      'The key "Backspace" is claimed by both "delete" and "test.macOnly".',
    );
  });
});
