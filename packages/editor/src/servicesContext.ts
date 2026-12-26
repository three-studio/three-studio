import { assertDefined } from '@three-studio/core';
import { createContext, useContext, useEffect, useReducer } from 'react';
import { contributedStores, watchServices, type EditorServices } from './services/services';

/**
 * The window's services, as its root made them: one object for the window's
 * life, so the value never changes and nothing re-renders for it. What changes
 * is in each service's store, read through a selector.
 *
 * In a file of its own beside `registriesContext.ts`, for the same reason: `Root`
 * then exports components only, and stays a boundary Fast Refresh can update.
 */
export const ServicesContext = createContext<EditorServices | null>(null);

/** The window's services. Throws outside `Root`, which provides them. */
export function useServices(): EditorServices {
  return assertDefined(useContext(ServicesContext), 'the services Root provides');
}

/**
 * Renders the caller again at every change of the window's stores, while
 * `watching` holds: an open menu, whose rows ask commands that may read any of
 * them. Closed, it subscribes to nothing.
 */
export function useServicesWhile(watching: boolean): void {
  const services = useServices();
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  useEffect(() => (watching ? watchServices(services, rerender) : undefined), [services, watching]);
}

/**
 * Renders the caller again when a module's service changes: for a view that asks
 * modules' code about what it draws. A count of those changes, for what it keeps
 * between two renders.
 */
export function useContributedStores(): number {
  const services = useServices();
  const [changes, rerender] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    const stops = contributedStores(services).map((store) => store.subscribe(rerender));
    return () => {
      for (const stop of stops) stop();
    };
  }, [services]);
  return changes;
}
