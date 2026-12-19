import { createMeshEntity, fixedId } from '@three-studio/core';
import { Box } from 'lucide-react';
import { beforeEach, describe, expect, it } from 'vitest';
import { currentContext, defineCommand } from '../src/commands/command';
import { addEntity } from '../src/commands/sceneCommands';
import { toggleGrid, toggleStats } from '../src/commands/viewCommands';
import { togglePause } from '../src/commands/playCommands';
import { createEditorRegistries, type EditorRegistries, type ToolbarPlace } from '../src/registries';
import { commandSnapshot, toolbarItems } from '../src/shell/toolbars';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ToolGroup, TransformOptions } from '../src/panels/EditToolbar';
import { RegistriesContext } from '../src/registriesContext';
import type { EditorServices } from '../src/services/services';
import { ServicesContext } from '../src/servicesContext';
import { builtInRegistries } from './registries';
import { testServices } from './services';

const registries = builtInRegistries();
const services = testServices({ registries });

/*
 * What the main toolbar, the edit view's header and the play bar hold: items
 * placed by registration, a command's button or a control of its own. What is
 * pinned here is that each place holds today's controls in today's order, and
 * that a command's button follows its command.
 */

/** What a place shows, in order: a command's label, or a control's own name. */
function shown(own: EditorRegistries, place: ToolbarPlace): string[] {
  const ctx = currentContext(own, testServices({ registries: own }));
  return toolbarItems(own, place).map(({ show }) =>
    'command' in show ? (own.commands.get(show.command)?.label(ctx) ?? `missing ${show.command}`) : show.component.name,
  );
}

beforeEach(() => {
  services.documents.select([]);
});

describe('a place', () => {
  it('lists its items by order, ties in the order they registered, and no other place’s', () => {
    const own = createEditorRegistries();
    /** A control named `name`, which is all a place's order needs to tell it apart. */
    const named = (name: string) => Object.defineProperty(() => null, 'name', { value: name });
    own.toolbar.register({ id: fixedId('toolbarItem', 'late'), place: 'edit.view', order: 20, show: { component: named('late') } });
    own.toolbar.register({ id: fixedId('toolbarItem', 'early'), place: 'edit.view', order: 10, show: { component: named('early') } });
    own.toolbar.register({ id: fixedId('toolbarItem', 'tie'), place: 'edit.view', order: 10, show: { component: named('tie') } });
    own.toolbar.register({ id: fixedId('toolbarItem', 'other'), place: 'play.view', order: 0, show: { component: named('other') } });
    expect(toolbarItems(own, 'edit.view').map(({ show }) => ('component' in show ? show.component.name : ''))).toEqual([
      'early',
      'tie',
      'late',
    ]);
  });
});

describe('the kernel’s places', () => {
  it.each<[ToolbarPlace, string[]]>([
    ['main.centre', ['Transport']],
    ['main.beside', ['DeviceButton']],
    ['main.end', ['BackendChip', 'LayoutButton']],
    ['edit.tools', ['ToolGroup']],
    ['edit.view', ['Gizmos', 'Grid', 'Animate in viewport', 'Stats']],
    ['play.status', ['RunningGame']],
    ['play.view', ['Physics', 'Stats']],
  ])('%s holds today’s controls in today’s order', (place, controls) => {
    expect(shown(registries, place)).toEqual(controls);
  });

  it('says what Physics shows, beside its label', () => {
    const [physics] = toolbarItems(registries, 'play.view');
    expect(physics?.show).toMatchObject({ icon: Box, hint: expect.stringContaining("Rapier's debug view") });
  });
});

describe('a command’s button', () => {
  it('is lit while its state is on, and the command turns it', () => {
    const lit = () => toggleGrid.checked?.(currentContext(registries, services));
    expect(lit()).toBe(true);
    services.viewport.toggleGrid();
    expect(lit()).toBe(false);
    toggleGrid.run(currentContext(registries, services));
    expect(lit()).toBe(true);
    expect(services.viewport.store.getState().showGrid).toBe(true);
  });

  it('lights Pause while paused', () => {
    const lit = () => togglePause.checked?.(currentContext(registries, services));
    expect(lit()).toBe(false);
    services.play.play();
    services.play.togglePause();
    expect(lit()).toBe(true);
    services.play.stop();
  });

  it('renders nothing new for a documents edit that moves none of its answers', () => {
    // What a drag does each frame: the documents written, the view's toggles untouched.
    const snapshot = () => commandSnapshot(toggleStats, currentContext(registries, services));
    const before = snapshot();
    addEntity(services.documents, createMeshEntity('box'));
    expect(snapshot()).toBe(before);

    services.viewport.toggleStats();
    expect(snapshot()).not.toBe(before);
    services.viewport.toggleStats();
  });

  it('changes with each of its answers: the label, the verdict, the wait, the state', () => {
    const own = createEditorRegistries();
    let answer = { label: 'A', can: true, checked: false };
    const command = defineCommand({
      id: fixedId('command', 'test.answers'),
      label: () => answer.label,
      can: () => answer.can,
      checked: () => answer.checked,
      run: () => {},
    });
    const ctx = currentContext(own, testServices({ registries: own }));
    const seen = new Set<string>([commandSnapshot(command, ctx)]);
    answer = { ...answer, label: 'B' };
    seen.add(commandSnapshot(command, ctx));
    answer = { ...answer, can: false };
    seen.add(commandSnapshot(command, ctx));
    answer = { ...answer, checked: true };
    seen.add(commandSnapshot(command, ctx));
    expect(seen.size).toBe(4);
  });
});

/*
 * The edit view's header: the tool group, then the active tool's options —
 * Pivot, Space and Snap the transform tools', none under Select.
 */
describe('the tool group', () => {
  /** What `component` draws in a window holding these registries and services. */
  const drawn = (own: EditorRegistries, windowServices: EditorServices, component: ComponentType) =>
    renderToStaticMarkup(
      createElement(
        RegistriesContext.Provider,
        { value: own },
        createElement(ServicesContext.Provider, { value: windowServices }, createElement(component)),
      ),
    );

  it('lists the registered tools in order, each key as engraved, the active one lit', () => {
    const markup = drawn(registries, services, ToolGroup);
    const buttons = [...markup.matchAll(/aria-label="([^"]+)" aria-pressed="(true|false)"/g)].map(
      ([, label, pressed]) => `${label}${pressed === 'true' ? ' (lit)' : ''}`,
    );
    expect(buttons).toEqual(['Select', 'Move (lit)', 'Rotate', 'Scale']);
    expect([...markup.matchAll(/data-tooltip-keys="([^"]+)"/g)].map(([, keys]) => keys)).toEqual(['Q', 'W', 'E', 'R']);
  });

  it('gives Move, Rotate and Scale the transform options, and Select none', () => {
    const options = registries.tools.values().map((tool) => [tool.id, tool.options]);
    expect(options).toEqual([
      ['select', undefined],
      ['translate', TransformOptions],
      ['rotate', TransformOptions],
      ['scale', TransformOptions],
    ]);
  });
});
