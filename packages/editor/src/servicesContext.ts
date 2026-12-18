import { assertDefined } from '@three-studio/core';
import { createContext, useContext } from 'react';
import type { EditorServices } from './services/services';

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
