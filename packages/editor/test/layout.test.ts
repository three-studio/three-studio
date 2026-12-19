import { decodeLayoutPreferences, emptyLayoutPreferences, fixedId, type LayoutPreferences } from '@three-studio/core';
import type { SerializedDockview } from 'dockview-react';
import { describe, expect, it, vi } from 'vitest';
import type { EditorRegistries } from '../src/registries';
import { isUsableLayout, type LayoutService } from '../src/services/layout';
import { MISSING_PANEL } from '../src/shell/panel';
import { builtInRegistries } from './registries';
import { testHost, testServices } from './services';

/** A window's layouts, read from a host whose file holds `stored`; what it writes is kept in `saved`. */
async function layoutsFrom(
  stored: LayoutPreferences,
  registries: EditorRegistries = builtInRegistries(),
): Promise<{ layout: LayoutService; saved: unknown[] }> {
  const saved: unknown[] = [];
  const host = testHost({
    'prefs:loadLayouts': stored,
    'prefs:saveLayouts': (preferences: unknown) => void saved.push(preferences),
  });
  const { layout } = testServices({ registries, host: host.bridge });
  await layout.load();
  return { layout, saved };
}

/** Whatever dockview wrote, through the check the service itself makes. */
function usable(value: unknown): SerializedDockview {
  if (!isUsableLayout(value)) throw new Error('a layout this build cannot show');
  return value;
}

const leaf = (views: string[]) => ({ type: 'leaf', data: { views, activeView: views[0], id: '1' } });
const layout = (root: unknown, panels: Record<string, unknown> = {}) => ({
  grid: { root, width: 100, height: 100, orientation: 'HORIZONTAL' },
  panels,
});

/**
 * Smallest layout that would actually render: one group holding one panel. The
 * Viewport's component, so that this build can show it, under the tag as its id,
 * so that two of them tell apart.
 */
const validLayout = (tag: string) =>
  layout({ type: 'branch', data: [leaf([tag])] }, { [tag]: { id: tag, contentComponent: 'viewport', title: tag } });

describe('the layouts, read once', () => {
  it('hands back the arrangement in use, and nothing before it is read', async () => {
    const { layout: before } = await layoutsFrom(emptyLayoutPreferences());
    expect(before.loaded()).toBe(true);
    expect(before.stored()).toBeNull();

    const { layout: read } = await layoutsFrom({ ...emptyLayoutPreferences(), working: validLayout('kept') });
    expect(read.stored()).toEqual(validLayout('kept'));
  });

  it('writes the arrangement in use, and forgets it on a reset, which remounts the dock', async () => {
    const { layout: service, saved } = await layoutsFrom(emptyLayoutPreferences());
    service.save(usable(validLayout('moved')));
    expect(service.stored()).toEqual(validLayout('moved'));
    service.resetToDefault();
    expect(service.stored()).toBeNull();
    // The dock's key: a fresh dock, with nothing stored, builds the default.
    expect(service.store.getState().resets).toBe(1);
    // Written as each change is made, without awaiting: the host answers later.
    await vi.waitFor(() => expect(saved).toHaveLength(2));
  });
});

describe('named templates', () => {
  it('replaces a template that reuses a name, and sorts by name', async () => {
    const { layout: service, saved } = await layoutsFrom(emptyLayoutPreferences());

    service.saveTemplate('Wide', usable(validLayout('first')));
    service.saveTemplate('Animation', usable(validLayout('other')));
    const replaced = service.saveTemplate('Wide', usable(validLayout('second')));

    expect(service.templates().map((entry) => entry.name)).toEqual(['Animation', 'Wide']);
    expect(service.templates().find((entry) => entry.name === 'Wide')?.layout).toEqual(validLayout('second'));

    // What an open Layouts menu follows: a delete keeps it open, and its row goes.
    const seen: string[][] = [];
    const stop = service.store.subscribe((state) => seen.push(state.templates.map((entry) => entry.name)));
    service.deleteTemplate(replaced.id);
    stop();
    expect(service.templates().map((entry) => entry.name)).toEqual(['Animation']);
    expect(seen).toEqual([['Animation']]);
    await vi.waitFor(() => expect(saved.at(-1)).toMatchObject({ templates: [{ name: 'Animation' }] }));
  });
});

describe('layout validity', () => {
  it('accepts a layout that places at least one panel', () => {
    expect(isUsableLayout(layout({ type: 'branch', data: [leaf(['viewport'])] }))).toBe(true);
  });

  /*
   * The shape that bricked the editor: a panel that fails to construct is
   * removed from its group but stays in `panels`, so the file looks complete
   * while every group is empty. dockview restores it without complaint into a
   * window with no tabs and no content, and it survived every restart because
   * it lived in the preferences file rather than in the code.
   */
  it('rejects a layout whose groups are all empty', () => {
    const orphaned = layout({ type: 'branch', data: [leaf([]), leaf([])] }, {
      viewport: { id: 'viewport', contentComponent: 'viewport' },
      hierarchy: { id: 'hierarchy', contentComponent: 'hierarchy' },
    });
    expect(isUsableLayout(orphaned)).toBe(false);
  });

  it('rejects null, what is no layout, and an empty grid', () => {
    expect(isUsableLayout(null)).toBe(false);
    expect(isUsableLayout('a layout')).toBe(false);
    expect(isUsableLayout(layout({ type: 'branch', data: [] }))).toBe(false);
  });

  it('does not hand back a stored layout that would render nothing', async () => {
    const { layout: service } = await layoutsFrom({
      ...emptyLayoutPreferences(),
      working: { grid: { root: { type: 'branch', data: [] } }, panels: { a: { id: 'a', contentComponent: 'viewport' } } },
    });
    expect(service.stored()).toBeNull();
  });

  it('rejects a layout whose panels dockview could not read', () => {
    const placed = (panel: unknown) => layout({ type: 'branch', data: [leaf(['a'])] }, { a: panel });
    expect(isUsableLayout(placed({ id: 'a', contentComponent: 'viewport' }))).toBe(true);
    expect(isUsableLayout(placed({ contentComponent: 'viewport' }))).toBe(false);
    expect(isUsableLayout(placed({ id: 'a', contentComponent: 3 }))).toBe(false);
    expect(isUsableLayout(placed('viewport'))).toBe(false);
  });
});

/*
 * A panel a module adds is named by every layout saved while the module was
 * there. Without it, the layout keeps the panel's place as a tab saying so,
 * rather than giving way to the default — and dockview never meets a component
 * it does not know, which it handled by mounting the panels before it and
 * leaving them mounted off the document.
 */
describe('a panel no part registers', () => {
  const probe = fixedId('panel', 'probe.panel');
  const withProbe = () =>
    layout({ type: 'branch', data: [leaf(['viewport', 'probe.panel'])] }, {
      viewport: { id: 'viewport', contentComponent: 'viewport', title: 'Viewport' },
      'probe.panel': { id: 'probe.panel', contentComponent: 'probe.panel', title: 'Probe' },
    });
  /** The kernel's registries, and the probe's panel beside them, as its module registers it. */
  const probed = () => {
    const registries = builtInRegistries();
    registries.panels.register({
      id: probe,
      title: 'Probe',
      component: () => null,
      place: { beside: [], otherwise: 'right' },
    });
    return registries;
  };

  it('keeps its place as a missing panel, its id, its title and its component kept, the rest as it was', async () => {
    const { layout: service } = await layoutsFrom({ ...emptyLayoutPreferences(), working: withProbe() });
    expect(service.stored()?.panels).toEqual({
      viewport: { id: 'viewport', contentComponent: 'viewport', title: 'Viewport' },
      'probe.panel': { id: 'probe.panel', contentComponent: MISSING_PANEL, title: 'Probe', params: { component: 'probe.panel' } },
    });
  });

  it('is its own again, saved as missing and read back with its module', async () => {
    const { layout: without, saved } = await layoutsFrom({ ...emptyLayoutPreferences(), working: withProbe() });
    without.save(usable(without.stored()));
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    const written = decodeLayoutPreferences(saved[0]);
    if (!written.ok) throw new Error('no layouts written');

    const { layout: back } = await layoutsFrom(written.value, probed());
    expect(back.stored()?.panels['probe.panel']).toEqual({
      id: 'probe.panel',
      contentComponent: 'probe.panel',
      title: 'Probe',
      params: {},
    });
  });

  /*
   * Every layout saved before the Game panel went names it, beside the
   * Viewport: it shows a Game tab saying its module is not loaded, the Viewport
   * beside it.
   */
  const withGame = () =>
    layout({ type: 'branch', data: [leaf(['viewport', 'game'])] }, {
      viewport: { id: 'viewport', contentComponent: 'viewport', title: 'Scene' },
      game: { id: 'game', contentComponent: 'game', title: 'Game' },
    });

  it('is a missing tab in the arrangement stored, and in a template applied', async () => {
    const { layout: service } = await layoutsFrom({ ...emptyLayoutPreferences(), working: withGame() });
    expect(service.stored()?.panels['game']?.contentComponent).toBe(MISSING_PANEL);

    const fromJSON = vi.fn();
    service.attachDock({ fromJSON, getPanel: vi.fn(), addPanel: vi.fn(), panels: [], toJSON: vi.fn() });
    expect(service.applyLayout(withGame())).toBe(true);
    expect(fromJSON.mock.calls[0]?.[0]).toMatchObject({
      panels: { viewport: { contentComponent: 'viewport' }, game: { contentComponent: MISSING_PANEL, params: { component: 'game' } } },
    });
    // An empty grid is still refused, for the default.
    expect(service.applyLayout(layout({ type: 'branch', data: [] }))).toBe(false);
    expect(fromJSON).toHaveBeenCalledTimes(1);
  });
});
