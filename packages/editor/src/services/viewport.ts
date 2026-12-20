import { fixedId } from '@three-studio/core';
import { createStore } from 'zustand';
import type { ViewportRegistries } from '../viewport/viewportRegistries';
import { EditorViewport } from '../viewport/EditorViewport';
import type { ViewportServices } from '../viewport/viewportServices';
import { TRANSFORM_SPACES, type ViewportState, type ViewportStateService } from './viewportState';

/** The window's one 3D view, made on first ask, and the edit view's state. */
export interface ViewportService extends ViewportStateService {
  /**
   * The viewport, made by the first caller that asks.
   *
   * Creation is async — it waits for a GPU device — and expensive, and more
   * than one part of the window wants it: the Viewport panel, the import
   * dialog's preview, the commands that place or frame. So whichever asks first
   * makes it, and every later ask is handed the same promise. A creation that
   * fails is said in `rendererError`, whoever asked.
   */
  acquire(): Promise<EditorViewport>;
  /** The viewport if it already exists, without forcing its creation. */
  current(): EditorViewport | null;
}

/**
 * The viewport service, handed the window's other services as a function of
 * none: the object that holds them holds this one too, so it does not exist
 * yet when this does. Read at the first `acquire()`, which comes long after the
 * root has finished making them.
 */
export function createViewportService(
  registries: ViewportRegistries,
  services: () => ViewportServices,
): ViewportService {
  const store = createStore<ViewportState>()(() => ({
    backend: null,
    rendererError: null,
    fps: 0,
    drawCalls: 0,
    triangles: 0,
    flySpeed: 10,
    fallbackLighting: false,
    animated: false,
    // The kernel's Move, by its id: the tools are above the services, and a
    // window starts on Move as it always has.
    tool: fixedId('viewportTool', 'translate'),
    gizmo: null,
    transformSpace: 'world',
    pivotMode: 'pivot',
    snapEnabled: false,
    showGizmos: true,
    showGrid: true,
    showStats: true,
    overlays: new Set(),
  }));
  const { getState: get, setState: set } = store;

  const state: ViewportStateService = {
    store,
    setTool: (tool) => set({ tool }),
    setGizmo: (gizmo) => set({ gizmo }),
    cycleTransformSpace: () => {
      const next = (TRANSFORM_SPACES.indexOf(get().transformSpace) + 1) % TRANSFORM_SPACES.length;
      set({ transformSpace: TRANSFORM_SPACES[next] ?? 'world' });
    },
    setTransformSpace: (transformSpace) => set({ transformSpace }),
    togglePivotMode: () => set({ pivotMode: get().pivotMode === 'center' ? 'pivot' : 'center' }),
    toggleSnap: () => set({ snapEnabled: !get().snapEnabled }),
    toggleGizmos: () => set({ showGizmos: !get().showGizmos }),
    toggleGrid: () => set({ showGrid: !get().showGrid }),
    toggleStats: () => set({ showStats: !get().showStats }),
    toggleOverlay: (id) => {
      // A new set, so that a selector on it sees the change.
      const overlays = new Set(get().overlays);
      if (!overlays.delete(id)) overlays.add(id);
      set({ overlays });
    },
    toggleAnimated: () => set({ animated: !get().animated }),
    setBackend: (backend) => set({ backend }),
    setStats: (stats) => set(stats),
    setFallbackLighting: (fallbackLighting) => set({ fallbackLighting }),
  };

  let pending: Promise<EditorViewport> | null = null;
  let made: EditorViewport | null = null;
  return {
    ...state,
    acquire() {
      pending ??= EditorViewport.create(registries, services(), state).then(
        (viewport) => {
          made = viewport;
          return viewport;
        },
        (cause: unknown) => {
          set({ rendererError: cause instanceof Error ? cause.message : String(cause) });
          throw cause;
        },
      );
      return pending;
    },
    current: () => made,
  };
}
