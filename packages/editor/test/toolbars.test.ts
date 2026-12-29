import { fixedId } from '@three-studio/core';
import { beforeEach, describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import { currentContext, defineCommand } from '../src/commands/command';
import { addEntity } from '../src/commands/sceneCommands';
import { toggleGrid, toggleStats } from '../src/commands/viewCommands';
import { togglePause } from '../src/commands/playCommands';
import { createEditorRegistries, type EditorRegistries, type ToolbarPlace } from '../src/registries';
import { commandSnapshot, toolbarItems } from '../src/shell/toolbars';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ToolGroup, TransformOptions } from '../src/panels/EditToolbar';
import { StageContext, type StageState } from '../src/panels/stage';
import { PausedBadge, ViewportStats } from '../src/panels/stageItems';
import { StatsLine } from '../src/panels/StatsLine';
import { SelectionCount } from '../src/shell/StatusBar';
import { viewState } from '../src/viewport/viewState';
import { RegistriesContext } from '../src/registriesContext';
import type { EditorServices } from '../src/services/services';
import { ServicesContext } from '../src/servicesContext';
import { sampledRegistries } from './registries';
import { testServices } from './services';

const registries = sampledRegistries();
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
    ['play.view', ['Stats']],
    ['project.create', ['New Folder']],
    ['project.view', []],
    ['status.start', ['SelectionCount']],
    ['status.end', ['EngineVersion']],
    ['stage.bar', ['PrefabModeBar']],
    ['stage.topLeft', ['SceneProblems']],
    ['stage.top', ['PausedBadge']],
    ['stage.topRight', ['ViewportStats']],
    ['stage.centre', ['StartingPill']],
    ['stage.bottom', ['CaptureHint']],
    ['stage.stats', ['DefaultLightsLine']],
  ])('%s holds today’s controls in today’s order', (place, controls) => {
    expect(shown(registries, place)).toEqual(controls);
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
    addEntity(services.documents, samples.boxEntity());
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

describe('the status bar', () => {
  it('counts the selection of the shown document', () => {
    // Rendered on the server, which reads a store's first state: nothing selected.
    const count = renderToStaticMarkup(createElement(ServicesContext.Provider, { value: services }, createElement(SelectionCount)));
    expect(count).toBe('<span>No selection</span>');
  });
});

describe('an item over the stage', () => {
  /** What `component` draws over a stage in this state. */
  const over = (stage: StageState, component: ComponentType, own = registries) =>
    renderToStaticMarkup(
      createElement(
        RegistriesContext.Provider,
        { value: own },
        createElement(
          ServicesContext.Provider,
          { value: services },
          createElement(StageContext.Provider, { value: stage }, createElement(component)),
        ),
      ),
    );
  const holds = { gameHasKeys: false, gameHasMouse: false };
  const editing = { view: viewState({ playState: 'stopped', gameShown: false, ...holds }), holdingScreen: false };
  const paused = { view: viewState({ playState: 'paused', gameShown: true, ...holds }), holdingScreen: false };

  it('shows from the stage alone: the paused badge only while paused', () => {
    expect(over(editing, PausedBadge)).toBe('');
    expect(over(paused, PausedBadge)).toContain('Paused');
  });

  it('keeps the stats off a stage that holds the screen, and the edit lines off the game', () => {
    expect(over(editing, ViewportStats)).toContain('Fly');
    expect(over(paused, ViewportStats)).not.toContain('Fly');
    expect(over({ ...paused, holdingScreen: true }, ViewportStats)).toBe('');
  });

  it('adds a line to the stats box after the kernel’s, while the scene is edited alone', () => {
    const own = sampledRegistries();
    const Weather = () => createElement(StatsLine, { label: 'Weather', value: 'Rain' });
    own.toolbar.register({ id: fixedId('toolbarItem', 'sample.weather'), place: 'stage.stats', order: 20, show: { component: Weather } });

    const labels = [...over(editing, ViewportStats, own).matchAll(/<span>([^<]+)<\/span>/g)].map(([, label]) => label);
    expect(labels).toEqual(['Backend', 'FPS', 'Draw calls', 'Tris', 'Fly', 'Lighting', 'Weather']);
    expect(over(paused, ViewportStats, own)).not.toContain('Weather');
  });
});
