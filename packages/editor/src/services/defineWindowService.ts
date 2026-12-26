import { assertDefined, type WindowServiceId } from '@three-studio/core';
import type { RuntimeRegistries } from '@three-studio/runtime';
import type { EditorServices } from './services';
import type { WindowService } from './windowService';

export interface WindowServiceDefinition<S extends WindowService = WindowService> {
  readonly id: WindowServiceId;
  /** Makes this window's, once the kernel's services are all there. `createEditorServices` alone calls it. */
  make(services: EditorServices, registries: RuntimeRegistries): S;
  /** This window's. Throws where it could not be made, which the Console said then. */
  of(services: EditorServices): S;
}

/**
 * A service made once for each window, and the one way to it: `of`, which its
 * module's commands, panes and views call with the services they are handed.
 * Typed by the definition, so nothing is found by an id and nothing asserted.
 */
export function defineWindowService<S extends WindowService>(definition: {
  readonly id: WindowServiceId;
  /** What it follows it subscribes to here: a window's services live as long as it does. `registries` are those the window runs. */
  create(services: EditorServices, registries: RuntimeRegistries): S;
}): WindowServiceDefinition<S> {
  const made = new WeakMap<EditorServices, S>();
  return {
    id: definition.id,
    make(services, registries) {
      const service = definition.create(services, registries);
      made.set(services, service);
      return service;
    },
    of: (services) => assertDefined(made.get(services), `the window's ${definition.id} service`),
  };
}
