import {
  assertDefined,
  prefabToScene,
  sceneToPrefab,
  type AssetId,
  type EntityId,
  type PrefabDoc,
  type SceneDoc,
} from '@three-studio/core';
import { create } from 'zustand';
import type { ViewportServices } from '../viewport/viewportServices';
import { useDocumentStore, type HistoryStash } from './documentStore';
import { useEditorStore } from './editorStore';
import { isSceneLocked } from './sceneLock';

/**
 * Editing one prefab on its own, with what was open set aside.
 *
 * Unity's Prefab Mode, and the reason it is cheap here: a prefab holds
 * `EntityDoc`s, so it *is* a scene once given an environment. The hierarchy,
 * the inspector, the gizmo and the binder all keep working on a `SceneDoc` and
 * none of them learns what a prefab is.
 *
 * A stack rather than a single slot, because a prefab places other prefabs: a
 * room holds a lamp, and reaching that lamp from the room is the same gesture
 * as reaching the room from the scene. Unity keeps the same breadcrumb.
 */

interface PrefabFrame {
  assetId: AssetId;
  name: string;
  /** What to put back when this frame is left — the scene, or the prefab above. */
  scene: SceneDoc;
  selection: readonly EntityId[];
  /**
   * The undo stack of what was set aside, and where its file stood.
   *
   * History is deliberately not shared across the boundary — see `open` — but
   * "not shared" was implemented as "destroyed": a double-click on a prefab
   * threw away an hour of scene undos, and that was the defect. Set aside and handed back.
   */
  history: HistoryStash;
}

interface PrefabModeState {
  /** Empty when an ordinary scene is open; deepest last. */
  stack: readonly PrefabFrame[];

  /*
   * Each action is handed the window's services: the prefabs are read from and
   * saved through its assets service, and what it says, it says through them.
   */

  /** Opens a prefab on top of whatever is open. */
  open: (services: ViewportServices, assetId: AssetId) => Promise<void>;
  /** Leaves the deepest one, saving it. */
  close: (services: ViewportServices) => Promise<void>;
  /** Leaves everything down to `depth` frames, saving each on the way. */
  closeTo: (services: ViewportServices, depth: number) => Promise<void>;
  /** Back to the scene, however deep. */
  exit: (services: ViewportServices) => Promise<void>;
  /**
   * Saves every open prefab and leaves them all open.
   *
   * For a gesture about to reload the window, which ends Prefab Mode by itself:
   * leaving first would put the scene back for nothing, and leave it there if
   * the main process's unsaved-changes prompt is cancelled.
   */
  saveAll: (services: ViewportServices) => Promise<void>;
}

export const usePrefabModeStore = create<PrefabModeState>()((set, get) => ({
  stack: [],

  open: async (services, assetId) => {
    // Not while the game runs, for two reasons. Stop puts back the scene Play
    // started from whenever it finds another document, and a prefab opened
    // meanwhile is one: it lost its edits to the scene, kept its undo stack
    // over it, and leaving then saved every entity of the scene into the
    // prefab's file. And a
    // prefab edited now would not reach the running game anyway — Play hands
    // the game the prefab table it read when it started.
    //
    // The scene lock's rule, asked of the lock, in words of its own: what is
    // refused here is a mode, not an edit of the scene.
    if (isSceneLocked()) {
      services.notifications.push({ kind: 'warning', title: 'Stop the game to open a prefab' });
      return;
    }

    const prefab = services.assets.store.getState().prefabs.get(assetId);
    if (!prefab) {
      services.notifications.push({ kind: 'warning', title: 'That prefab is not in the project' });
      return;
    }

    // A prefab that is already open cannot be opened inside itself. Reachable
    // by hand-editing a file, and a breadcrumb that repeats is a breadcrumb
    // nobody can read their way out of.
    if (get().stack.some((frame) => frame.assetId === assetId)) {
      services.notifications.push({
        kind: 'warning',
        title: `"${prefab.name}" is already open`,
        description: 'Use the breadcrumb to go back to it.',
      });
      return;
    }

    const document = useDocumentStore.getState();
    const scene = document.scene;
    const selection = useEditorStore.getState().selection;

    // History is not kept across the boundary: an undo in Prefab Mode taking
    // back a scene edit made ten minutes ago is the kind of surprise that
    // costs someone an afternoon. Set aside rather than dropped, so leaving
    // gives it back — the prefab starts with an empty stack either way.
    const history = document.historyStash();

    // The frame goes on before the load empties the document's stack, so the
    // unsaved work is in one place or both, never in neither: the main process
    // is told what is unsaved from a subscription, as each store changes, and
    // in between it would hear that the window had nothing to lose.
    set({
      stack: [...get().stack, { assetId, name: prefab.name, scene, selection, history }],
    });

    document.replaceScene(prefabToScene(prefab));
    useEditorStore.getState().setSelection([prefab.root]);
  },

  close: (services) => get().closeTo(services, get().stack.length - 1),

  closeTo: async (services, depth) => {
    const target = Math.max(0, depth);

    // Innermost first: each frame stashed the document that was open when it
    // was pushed, so unwinding in the other order would restore a scene that
    // is two edits stale.
    while (get().stack.length > target) {
      const stack = get().stack;
      const frame = assertDefined(stack.at(-1), 'the deepest open prefab');

      const original = services.assets.store.getState().prefabs.get(frame.assetId);
      if (original) {
        // Saved on the way out rather than on a button. Unity defaults to auto
        // save in Prefab Mode, and the alternative — a mode you can leave
        // having silently lost the last ten minutes — is not worth the toggle.
        await services.assets.savePrefab(frame.assetId, sceneToPrefab(useDocumentStore.getState().scene, original));
      }

      // `keepHistory`, because this is a restore and not a load: the scene comes
      // back exactly as unsaved as it was left. Then its own stack, which the
      // prefab's has been sitting on top of.
      useDocumentStore.getState().replaceScene(frame.scene, { keepHistory: true });
      useDocumentStore.getState().restoreHistory(frame.history);
      // Off the stack only once its work is back in the document, for the
      // reason `open` pushes before it loads: popping first told the main
      // process, for an instant, that a window with an unsaved scene had
      // nothing to lose.
      set({ stack: stack.slice(0, -1) });
      useEditorStore.getState().setSelection([...frame.selection]);
    }
  },

  exit: (services) => get().closeTo(services, 0),

  saveAll: async (services) => {
    const composed = composedPrefabMode();
    if (composed === null) return;

    // What leaving would save, in the order it would save it: a test holds
    // `composedPrefabMode` equal to what `closeTo` writes.
    const saved = new Set<AssetId>();
    for (const frame of [...get().stack].reverse()) {
      // Held in the table `composedPrefabMode` copied from the project's, so a
      // prefab the project has lost is not in it.
      const prefab = composed.prefabs.get(frame.assetId);
      if (prefab === undefined) continue;
      await services.assets.savePrefab(frame.assetId, prefab);
      saved.add(frame.assetId);
    }

    // Then clean whatever was just written, where each one's history lives: a
    // frame holds the stack of the document open when it was pushed — the
    // prefab of the frame below it — and the live document is the deepest
    // prefab. Frame 0 holds the scene's, which was not saved, so the window
    // reads unsaved for exactly what the reload would throw away.
    const { stack } = get();
    const cleaned = stack.map((frame, index) => {
      const owner = stack[index - 1];
      if (owner === undefined || !saved.has(owner.assetId)) return frame;
      return { ...frame, history: { ...frame.history, savedRevision: frame.history.revision } };
    });
    if (cleaned.some((frame, index) => frame !== stack[index])) set({ stack: cleaned });
    const deepest = stack.at(-1);
    if (deepest && saved.has(deepest.assetId)) useDocumentStore.getState().markClean();
  },
}));

/** True while a prefab is open, for anything that must behave differently. */
export function inPrefabMode(): boolean {
  return usePrefabModeStore.getState().stack.length > 0;
}

/** The prefab being edited, deepest first open last. `null` in a scene. */
export function currentPrefabFrame(): PrefabFrame | null {
  return usePrefabModeStore.getState().stack.at(-1) ?? null;
}

/**
 * Whether a document Prefab Mode has set aside holds work its file does not:
 * the scene under frame 0, or a prefab with another one opened inside it.
 *
 * Here because the frames are this store's. A selector returning a boolean, so
 * a component reading it re-renders when the answer moves and not on every
 * frame pushed.
 */
export const selectSetAsideUnsaved = (state: Pick<PrefabModeState, 'stack'>): boolean =>
  state.stack.some((frame) => frame.history.revision !== frame.history.savedRevision);

/**
 * What Prefab Mode would leave behind, without leaving it: the scene it was
 * entered from, and the prefab table with every open prefab's unsaved edits in
 * it. `null` in a scene.
 *
 * For a launch, which runs what is on screen and may neither save nor change
 * what the person is editing. Each open prefab is the document one frame above
 * it — the live document for the deepest — written over the project's original,
 * which is exactly what `closeTo` saves as it unwinds; a test holds the two
 * together, so a change to one that the other misses fails there.
 */
export function composedPrefabMode(): {
  scene: SceneDoc;
  prefabs: ReadonlyMap<AssetId, PrefabDoc>;
} | null {
  const { stack } = usePrefabModeStore.getState();
  if (stack.length === 0) return null;

  const stored = useDocumentStore.getState().prefabs;
  const prefabs = new Map(stored);
  stack.forEach((frame, index) => {
    const original = stored.get(frame.assetId);
    // `closeTo` saves nothing for a prefab gone from the project, so neither
    // does this.
    if (!original) return;
    const document = stack[index + 1]?.scene ?? useDocumentStore.getState().scene;
    prefabs.set(frame.assetId, sceneToPrefab(document, original));
  });
  return { scene: assertDefined(stack[0], 'the frame Prefab Mode was entered from').scene, prefabs };
}
