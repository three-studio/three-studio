import type { ViewportRegistries } from '../viewport/viewportRegistries';
import { EditorViewport } from '../viewport/EditorViewport';
import type { ViewportServices } from '../viewport/viewportServices';

/** The window's one 3D view, made on first ask. */
export interface ViewportService {
  /**
   * The viewport, made by the first caller that asks.
   *
   * Creation is async — it waits for a GPU device — and expensive, and more
   * than one part of the window wants it: the Viewport panel, the import
   * dialog's preview, the commands that place or frame. So whichever asks first
   * makes it, and every later ask is handed the same promise.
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
  let pending: Promise<EditorViewport> | null = null;
  let made: EditorViewport | null = null;
  return {
    acquire() {
      pending ??= EditorViewport.create(registries, services()).then((viewport) => {
        made = viewport;
        return viewport;
      });
      return pending;
    },
    current: () => made,
  };
}
