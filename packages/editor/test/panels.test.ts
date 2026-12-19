import type { PanelId } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { CONSOLE_PANEL, VIEWPORT_PANEL, panelOptions, type Panel } from '../src/shell/panel';
import { builtInRegistries } from './registries';

/*
 * The panels the editor can show, which the Window menu lists in this order.
 * The game plays in the Viewport, so there is no Game panel among them, and a
 * Viewport closed during Play — or before it — has to come back somewhere it
 * can show the game: it is the game's only view.
 */

const { panels } = builtInRegistries();

function kernel(id: PanelId): Panel {
  const panel = panels.get(id);
  if (panel === undefined) throw new Error(`no ${id} panel`);
  return panel;
}

/** Where `panel` opens among these open panels: all `panelOptions` asks of a dock. */
const placed = (panel: Panel, ...open: string[]) => panelOptions(panel, (id) => open.includes(id));

describe('the kernel’s panels', () => {
  it('are the Viewport, the Hierarchy, the Inspector, the Project panel and the Console, in that order', () => {
    expect(panels.values().map(({ id, title }) => [id, title])).toEqual([
      ['viewport', 'Viewport'],
      ['hierarchy', 'Hierarchy'],
      ['inspector', 'Inspector'],
      ['project', 'Project'],
      ['console', 'Console'],
    ]);
  });
});

describe('where the Viewport comes back', () => {
  const viewport = kernel(VIEWPORT_PANEL);

  it('goes above the Project panel when that is open, as the default arrangement has it', () => {
    expect(placed(viewport, 'hierarchy', 'project', 'console').position).toEqual({
      referencePanel: 'project',
      direction: 'above',
    });
  });

  it('goes right of the Hierarchy when only that is open', () => {
    expect(placed(viewport, 'hierarchy', 'inspector').position).toEqual({ referencePanel: 'hierarchy', direction: 'right' });
  });

  it('goes into the active group when neither is', () => {
    expect(placed(viewport, 'inspector')).toEqual({ id: 'viewport', component: 'viewport', title: 'Viewport' });
  });
});

describe('where the Console comes back', () => {
  const console = kernel(CONSOLE_PANEL);

  it('joins the Project panel’s group when that is open', () => {
    expect(placed(console, 'project').position).toEqual({ referencePanel: 'project', direction: 'within' });
  });

  it('goes along the bottom edge when it is not', () => {
    expect(placed(console, 'viewport')).toEqual({
      id: 'console',
      component: 'console',
      title: 'Console',
      position: { direction: 'below' },
    });
  });
});
