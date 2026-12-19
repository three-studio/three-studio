import { emptyLayoutPreferences, type LayoutPreferences } from '@three-studio/core';
import type { SerializedDockview } from 'dockview-react';
import { describe, expect, it, vi } from 'vitest';
import { isUsableLayout, type LayoutService } from '../src/services/layout';
import { builtInRegistries } from './registries';
import { testHost, testServices } from './services';

/** The kernel's panels, which the layouts are read against. */
const { panels } = builtInRegistries();

/** A window's layouts, read from a host whose file holds `stored`; what it writes is kept in `saved`. */
async function layoutsFrom(stored: LayoutPreferences): Promise<{ layout: LayoutService; saved: unknown[] }> {
  const saved: unknown[] = [];
  const host = testHost({
    'prefs:loadLayouts': stored,
    'prefs:saveLayouts': (preferences: unknown) => void saved.push(preferences),
  });
  const { layout } = testServices({ host: host.bridge });
  await layout.load();
  return { layout, saved };
}

/** Whatever dockview wrote, through the check the service itself makes. */
function usable(value: unknown): SerializedDockview {
  if (!isUsableLayout(value, panels)) throw new Error('a layout this build cannot show');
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
    expect(isUsableLayout(layout({ type: 'branch', data: [leaf(['viewport'])] }), panels)).toBe(true);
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
    expect(isUsableLayout(orphaned, panels)).toBe(false);
  });

  it('rejects null, what is no layout, and an empty grid', () => {
    expect(isUsableLayout(null, panels)).toBe(false);
    expect(isUsableLayout('a layout', panels)).toBe(false);
    expect(isUsableLayout(layout({ type: 'branch', data: [] }), panels)).toBe(false);
  });

  it('does not hand back a stored layout that would render nothing', async () => {
    const { layout: service } = await layoutsFrom({
      ...emptyLayoutPreferences(),
      working: { grid: { root: { type: 'branch', data: [] } }, panels: { a: { id: 'a', contentComponent: 'viewport' } } },
    });
    expect(service.stored()).toBeNull();
  });

  /*
   * Every layout saved before the Game panel went names it, beside the
   * Viewport. Handed to dockview, `fromJSON` mounted the Viewport, threw on
   * `game`, and its revert left that Viewport mounted off the document for as
   * long as the dock lived — where it stopped every Play Full Screen. Such a
   * layout gives way to the default as it always did, only without dockview
   * ever seeing it.
   */
  const withGame = () =>
    layout({ type: 'branch', data: [leaf(['viewport', 'game'])] }, {
      viewport: { id: 'viewport', contentComponent: 'viewport', title: 'Scene' },
      game: { id: 'game', contentComponent: 'game', title: 'Game' },
    });

  it('rejects a layout naming a panel this build does not have', () => {
    const editorsOwn = layout({ type: 'branch', data: [leaf(['viewport', 'console'])] }, {
      viewport: { id: 'viewport', contentComponent: 'viewport' },
      console: { id: 'console', contentComponent: 'console' },
    });

    expect(isUsableLayout(withGame(), panels)).toBe(false);
    expect(isUsableLayout(editorsOwn, panels)).toBe(true);
  });

  it('reads a panel’s component where dockview does: its view’s content first', () => {
    const panel = (view: unknown) =>
      layout({ type: 'branch', data: [leaf(['a'])] }, { a: { id: 'a', contentComponent: 'viewport', view } });

    expect(isUsableLayout(panel({ content: { id: 'game' } }), panels)).toBe(false);
    expect(isUsableLayout(panel({ content: { id: 'inspector' } }), panels)).toBe(true);
  });

  it('does not hand back a stored layout naming a panel this build does not have', async () => {
    const { layout: service } = await layoutsFrom({ ...emptyLayoutPreferences(), working: withGame() });
    expect(service.stored()).toBeNull();
  });

  it('does not hand dockview a template naming a panel this build does not have', async () => {
    const { layout: service } = await layoutsFrom(emptyLayoutPreferences());
    const fromJSON = vi.fn();
    service.attachDock({ fromJSON, getPanel: vi.fn(), addPanel: vi.fn(), panels: [], toJSON: vi.fn() });

    expect(service.applyLayout(withGame())).toBe(false);
    expect(fromJSON).not.toHaveBeenCalled();

    expect(service.applyLayout(validLayout('kept'))).toBe(true);
    expect(fromJSON).toHaveBeenCalledTimes(1);
  });
});
