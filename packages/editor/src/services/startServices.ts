import type { Registry, WindowServiceId } from '@three-studio/core';
import { contained } from './contained';
import type { WindowServiceDefinition } from './defineWindowService';
import type { EditorServices } from './services';

/**
 * Starts every service a module gives the window that has something to start,
 * and returns what stops them. The window's root calls it once it is mounted.
 *
 * Each contained, its stop too: one that throws is said in the Console and
 * costs what its module does in the window. One that could not be made has
 * nothing to start, and was said then — a contribution's fault is said once.
 */
export function startServices(
  registries: { readonly windowServices: Registry<WindowServiceId, WindowServiceDefinition> },
  services: EditorServices,
): () => void {
  const stops = registries.windowServices.values().map((definition) => {
    const contribution = { kind: 'window service', id: definition.id };
    const stop = contained(services.console, contribution, () => definition.of(services).start?.(), undefined);
    return () => contained(services.console, contribution, () => stop?.(), undefined);
  });
  return () => {
    for (const stop of stops) stop();
  };
}
