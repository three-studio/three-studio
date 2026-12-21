import { useStore } from 'zustand';
import { sceneLocked } from '../services/play';
import { useServices } from '../servicesContext';

/*
 * From the press of Play until Stop, nothing edits the scene document.
 *
 * Every surface used to edit it while the game ran, and Stop put back the copy
 * taken at the press, keeping the history. An edit made during Play vanished
 * at Stop while its undo entry stayed — so the next Cmd+Z applied patches made
 * against a document Stop had replaced: an entity removed that the restored
 * scene never had, an order rewritten by index. Cmd+S during Play wrote those
 * edits to disk and marked the scene saved, then Stop took them out of memory,
 * leaving on screen what was not on disk, with nothing to say so. An edit that
 * cannot last is now refused where it is made, and said.
 *
 * The lock is read from Play's own state (`sceneLocked`): the documents' guard
 * (`documents.locked()`), the commands, the menus and the panels ask it, and
 * cannot disagree about when the scene is locked. What a refusal says is
 * Play's (`play.refuse()`).
 */

/**
 * Whether the scene is locked, for React. A boolean selector, so a panel
 * re-renders when the lock moves and not at every change of Play's state.
 */
export function useSceneLocked(): boolean {
  return useStore(useServices().play.store, (state) => sceneLocked(state.playState));
}

/** What a greyed control says: a menu row's detail, a tooltip's hint. */
export const STOP_TO_EDIT = 'Stop to edit';
