import { activateCore } from '@three-studio/core';
import { activateBackend, createBackendRegistries, type BackendRegistries } from '@three-studio/project';

/** The command line's registries with the kernel's built-ins in them, as its composition root makes them: core, then the backend. */
export function builtInRegistries(): BackendRegistries {
  const registries = createBackendRegistries();
  activateCore(registries);
  activateBackend(registries);
  return registries;
}
