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

/**
 * Calls `listener` whenever any of the window's stores changes; returns the
 * stop.
 *
 * For a view built from commands — an open menu — whose rows ask the commands
 * and so read any store: subscribing to each answer it reads would mean
 * knowing what every command reads, a module's included. Asked only while the
 * view is open, so a closed menu costs nothing, where the menu bar's eight
 * subscriptions re-rendered it at every selection, lock and project change.
 *
 * The audio and shortcuts services keep no store. A module's own state is not
 * here either, keyed by the services as it is: a menu built when it opens reads
 * it then, and a view that shows it follows the module's own store.
 */
export function watchServices(services: EditorServices, listener: () => void): () => void {
  const stores: readonly { subscribe(listener: () => void): () => void }[] = [
    services.play.store,
    services.documents.store,
    services.project.store,
    services.assets.store,
    services.import.store,
    services.scripts.store,
    services.devices.store,
    services.layout.store,
    services.ui.store,
    services.notifications.store,
    services.dialogs.store,
    services.console.store,
    services.settings.store,
    services.viewport.store,
  ];
  const stops = stores.map((store) => store.subscribe(listener));
  return () => {
    for (const stop of stops) stop();
  };
}
