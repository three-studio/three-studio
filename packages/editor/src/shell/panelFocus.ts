import type { PanelId } from '@three-studio/core';
import type { ViewportServices } from '../viewport/viewportServices';
import { CONSOLE_PANEL, INSPECTOR_PANEL, PROJECT_PANEL, VIEWPORT_PANEL } from './panel';

/*
 * Which panel a change of state brings forward.
 *
 * `commands/` used to do this itself: `startPlay` called `showPanel` and
 * `revealAsset` called `showPanel('project')`, so the command layer imported the
 * shell and reached into the dock. **Starting the game and showing a panel are
 * two things** — the second is a reaction to the first, and a reaction belongs
 * on the side that owns the arrangement. Scene Settings… is the third: the
 * command empties the selection and counts a request, and the Inspector coming
 * forward is decided here. A failed Play's Show Console is the fourth, counted
 * the same way.
 *
 * It is the same shape as the ui service's `renaming` and `paletteOpen`: a command
 * writes state, a view reads it. The difference is that a panel cannot bring
 * *itself* forward — a closed one is not mounted to read anything — so the
 * reading happens once, here, for the whole shell.
 */

/** The state this decision is made from, gathered from wherever it lives. */
export interface FocusInputs {
  /** Anything but stopped: paused still shows the game. */
  playing: boolean;
  /** The asset the assets service's `reveal` last pointed at, or `null`. */
  revealed: string | null;
  /** How many times Scene Settings… was asked for: the ui service's `sceneSettingsRequests`. */
  sceneSettings: number;
  /** How many times the Console was asked for: the ui service's `consoleRequests`. */
  console: number;
}

/**
 * The panel to bring forward for this change, or `null` to leave the dock alone.
 *
 * A **transition**, never a state, and that is what makes it safe to run on
 * every store change: a panel brought forward because of what *is* — a game
 * running, an asset revealed — would be yanked back in front every time
 * anything else moved.
 *
 * Play wins over a reveal, a Scene Settings request or a Console request in the
 * same change, which cannot happen today and costs nothing to settle: what the
 * author asked for last is the game.
 */
export function panelForChange(before: FocusInputs, after: FocusInputs): PanelId | null {
  /*
   * The Viewport is where the game plays, so starting the game brings it
   * forward — and `showPanel` reopens it when it was closed, which is why this
   * is not merely a nicety: without it, the game would start with nothing on
   * screen to show it.
   *
   * Stop brings nothing. The edit view comes back in the same panel, and
   * whatever else changed with it is for the rules below.
   */
  if (after.playing && !before.playing) return VIEWPORT_PANEL;

  /*
   * Scene Settings… asks for the scene's own pane, which is the Inspector with
   * nothing selected: behind another tab, the gesture would empty the selection
   * and show nothing. Every request moves the count, a second one included.
   */
  if (after.sceneSettings !== before.sceneSettings) return INSPECTOR_PANEL;

  /*
   * A failed Play's toast offers the Console, where the compile errors or the
   * start's error are written out in full. A count, like Scene Settings, and
   * `showPanel` reopens a Console that was closed.
   */
  if (after.console !== before.console) return CONSOLE_PANEL;

  /*
   * Revealing an asset is a request to look at it, and looking at it is not
   * possible with the Project panel behind another tab. Only a *new* reveal
   * counts: the panel clears `revealed` once it has drawn the highlight, and
   * that is not a request for anything.
   */
  if (after.revealed !== null && after.revealed !== before.revealed) return PROJECT_PANEL;

  return null;
}

function inputs({ play, assets, ui }: ViewportServices): FocusInputs {
  return {
    playing: play.store.getState().playState !== 'stopped',
    revealed: assets.store.getState().revealed,
    sceneSettings: ui.store.getState().sceneSettingsRequests,
    console: ui.store.getState().consoleRequests,
  };
}

/**
 * Watches for those changes while the dock is mounted.
 *
 * A subscription per store rather than a selector each, because the decision reads
 * them all and has to see them together. Every store change reads four fields and
 * compares them, which is nothing beside what a store change already costs in
 * React.
 */
export function watchPanelFocus(services: ViewportServices): () => void {
  let previous = inputs(services);

  const react = (): void => {
    const next = inputs(services);
    const panel = panelForChange(previous, next);
    previous = next;
    if (panel !== null) services.layout.showPanel(panel);
  };

  const stops = [services.ui.store.subscribe(react), services.assets.store.subscribe(react), services.play.store.subscribe(react)];
  return () => {
    for (const stop of stops) stop();
  };
}
