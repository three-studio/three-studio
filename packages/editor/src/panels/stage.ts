import { createContext, useContext } from 'react';
import type { ViewState } from '../viewport/viewState';

/*
 * What an item over the Viewport's stage reads — Unity's Overlays: which view
 * shows and whether the stage holds the screen. The Viewport panel provides it
 * and renders the stage's places (`stage.*`), each item deciding for itself
 * whether it shows, so a module's item floats over the edit view or the game as
 * it reads this.
 */

export interface StageState {
  /** Which view shows, what the game holds, and where the kernel's items may show (`view.overlays`). */
  readonly view: ViewState;
  /** Whether the stage holds the screen: Play Full Screen, the game as a player sees it. */
  readonly holdingScreen: boolean;
}

export const StageContext = createContext<StageState | null>(null);

/** The stage's state, for an item placed over it. */
export function useStage(): StageState {
  const stage = useContext(StageContext);
  if (stage === null) throw new Error('useStage is read by an item over the Viewport’s stage, and this is not one.');
  return stage;
}

/** Whether the stats show: on, and not while the stage holds the screen — full screen is the game as a player sees it. */
export function statsShown(stage: StageState, showStats: boolean): boolean {
  return showStats && !stage.holdingScreen;
}
