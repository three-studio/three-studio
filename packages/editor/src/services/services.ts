import type { ViewportServices } from '../viewport/viewportServices';
import type { ViewportService } from './viewport';

/**
 * What an editor window holds beside its document and its registries: one
 * object, made once by the window's root and never disposed — the window's end
 * is its end, as it is the registries'.
 *
 * Reached through `useServices()` in React, `ctx.services` in a command, a pane
 * extension's own context, and as a parameter everywhere else: never imported,
 * never looked up in a module. That is what lets a test make a window's worth
 * of them per test, with nothing to reset between two.
 *
 * Every service but the viewport's is declared by `ViewportServices`, which the
 * viewport is made with.
 */
export interface EditorServices extends ViewportServices {
  readonly viewport: ViewportService;
}
