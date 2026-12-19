import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { activateCore, createMeshEntity, fixedId } from '@three-studio/core';
import {
  EDIT_MENU,
  HIERARCHY_ROW_MENU,
  WINDOW_MENU,
  activateEditor,
  buildMenu,
  createEditorRegistries,
  defineCommand,
  type EditorRegistries,
} from '@three-studio/editor';
import type { MenuEntry } from '@three-studio/ui';
import { activateRuntime } from '@three-studio/runtime';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { contextFor, currentContext } from '../packages/editor/src/commands/command';
import { addEntity } from '../packages/editor/src/commands/sceneCommands';
import { paletteEntries } from '../packages/editor/src/shell/palette';
import { PanelContext, panelOptions } from '../packages/editor/src/shell/panel';
import { commandSnapshot, toolbarItems } from '../packages/editor/src/shell/toolbars';
import { builtInRegistries } from '../packages/editor/test/registries';
import { testHost, testServices } from '../packages/editor/test/services';
import { FlagButton, PROBE_MENU, activate, flag, ping, probeOf, probePanel } from './probe/editor';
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
    expect(listed).toEqual([...alone.map((entry) => entry.id), 'probe.ping', 'probe.flag']);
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

describe('a module’s menus', () => {
  const labels = (menu: readonly MenuEntry[]): string[] => menu.map((entry) => entry?.label ?? '─');

  it('puts its own menu in the bar, after Window', () => {
    const registries = withProbe();
    const bar = [...registries.menuBar.values()].sort((a, b) => a.order - b.order).map((menu) => menu.label);
    expect(bar).toEqual(['File', 'Edit', 'Add', 'Scene', 'Window', 'Probe']);

    const services = testServices({ registries });
    expect(labels(buildMenu(registries, PROBE_MENU, currentContext(registries, services)))).toEqual([
      'Probe: Ping',
      'Probe: Flag',
    ]);
  });

  it('adds a section to a kernel menu, between two of the kernel’s, the kernel’s groups kept whole', () => {
    const registries = withProbe();
    const services = testServices({ registries });
    expect(labels(buildMenu(registries, EDIT_MENU, currentContext(registries, services)))).toEqual([
      'Command Palette…',
      '─',
      'Undo',
      'Redo',
      'Keep Tuned Values',
      '─',
      'Probe: Ping',
      '─',
      'Duplicate',
      'Delete',
      'Group Selection',
      '─',
      'Project Settings…',
    ]);
  });

  it('adds a section to a Hierarchy row, asked whether it applies', () => {
    const registries = withProbe();
    const services = testServices({ registries });
    const one = addEntity(services.documents, createMeshEntity('box'));
    const two = addEntity(services.documents, createMeshEntity('sphere'));

    const row = (ids: readonly typeof one[]) => labels(buildMenu(registries, HIERARCHY_ROW_MENU, contextFor(registries, services, ids)));
    expect(row([one]).slice(-2)).toEqual(['─', 'Probe: Flag']);
    // Its condition refuses two rows: its section goes, and its separator with it.
    expect(row([one, two])).not.toContain('Probe: Flag');
    expect(row([one, two]).at(-1)).not.toBe('─');
  });

  it('says its state where a menu and the palette read it', () => {
    const registries = withProbe();
    const services = testServices({ registries });
    const flagRow = () => buildMenu(registries, PROBE_MENU, currentContext(registries, services)).find((entry) => entry?.label === 'Probe: Flag');
    expect(flagRow()?.checked).toBe(false);

    flagRow()?.onSelect?.();
    expect(probeOf(services).flagged).toBe(true);
    expect(flagRow()?.checked).toBe(true);
    const listed = paletteEntries(registries, currentContext(registries, services)).find((entry) => entry.id === flag.id);
    expect(listed?.checked).toBe(true);
  });
});

describe('a module’s toolbar items', () => {
  it('places a command’s button and a control of its own among the kernel’s, by order', () => {
    const registries = withProbe();
    expect(toolbarItems(registries, 'edit.view').map((item) => item.id)).toEqual([
      'gizmos',
      'grid',
      'probe.ping',
      'animate',
      'edit.stats',
    ]);
    const end = toolbarItems(registries, 'main.end');
    expect(end.map((item) => item.id)).toEqual(['backend', 'layouts', 'probe.flag']);
    expect(end.at(-1)?.show).toEqual({ component: FlagButton });
  });

  it('shows its command’s answers on its button, which move when the command runs', () => {
    const registries = withProbe();
    const services = testServices({ registries });
    const snapshot = () => commandSnapshot(flag, currentContext(registries, services));
    const before = snapshot();
    expect(before).toBe(['Probe: Flag', true, false, false].join('\n'));

    flag.run(currentContext(registries, services));
    expect(snapshot()).toBe(['Probe: Flag', true, false, true].join('\n'));
  });
});

describe('a module’s panel', () => {
  it('is listed in the Window menu after the kernel’s', () => {
    const registries = withProbe();
    const services = testServices({ registries });
    const rows = buildMenu(registries, WINDOW_MENU, currentContext(registries, services)).map((entry) => entry?.label ?? '─');
    expect(rows).toEqual(['Viewport', 'Hierarchy', 'Inspector', 'Project', 'Console', 'Probe', '─', 'Layouts']);
  });

  it('opens where its place says: in the Inspector’s group, else along the right edge', () => {
    expect(panelOptions(probePanel, (id) => id === 'inspector').position).toEqual({
      referencePanel: 'inspector',
      direction: 'within',
    });
    expect(panelOptions(probePanel, () => false)).toEqual({
      id: 'probe.panel',
      component: 'probe.panel',
      title: 'Probe',
      position: { direction: 'right' },
    });
  });

  it('reads whether its tab is on screen from `usePanel`, with no dock in its props', () => {
    const drawn = (visible: boolean) =>
      renderToStaticMarkup(createElement(PanelContext.Provider, { value: { visible } }, createElement(probePanel.component)));
    expect(drawn(true)).toBe('<p>Probe on screen</p>');
    expect(drawn(false)).toBe('<p>Probe hidden</p>');
  });
});
