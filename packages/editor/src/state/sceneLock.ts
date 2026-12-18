import { useDocumentStore } from './documentStore';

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
 * The lock is the document's, pushed by Play at its press and taken back at its
 * Stop: the document's guard, the commands, the menus and the panels ask here,
 * one place, and cannot disagree about when the scene is locked. What a refusal
 * says is Play's, which holds the lock.
 */

/** Read now: for the document's guard, a command's `can()`, a gesture. */
export function isSceneLocked(): boolean {
  return useDocumentStore.getState().lockedBy !== null;
}

/**
 * The same for React. A boolean selector, so a panel re-renders when the lock
 * moves and not at every change of the document.
 */
export function useSceneLocked(): boolean {
  return useDocumentStore((state) => state.lockedBy !== null);
}

/** What a greyed control says: a menu row's detail, a tooltip's hint. */
export const STOP_TO_EDIT = 'Stop to edit';

/**
 * Says a refused gesture: one warning, never stacked, with the way out on it,
 * gone at Stop. Nothing when the scene is not locked.
 */
export function refuseWhileLocked(): void {
  useDocumentStore.getState().lockedBy?.refuse();
}
