import { useCallback } from 'react';
import { currentContext, type EditorContext } from './commands/command';
import { useRegistries } from './registriesContext';
import { useServices } from './servicesContext';

/**
 * Reads what a gesture acts on, for a component that asks a command and runs
 * it. A function rather than the context itself: one read at a render would be
 * run against a selection that has moved by the click.
 */
export function useEditorContext(): () => EditorContext {
  const registries = useRegistries();
  const services = useServices();
  return useCallback(() => currentContext(registries, services), [registries, services]);
}
