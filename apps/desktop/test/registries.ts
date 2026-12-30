import { activateCore } from '@three-studio/core';
import { activateBackend, createBackendRegistries, type BackendRegistries } from '@three-studio/project';

/**
 * The desktop main's registries with the kernel's built-ins in them, as its
 * composition root makes them: core, then the backend.
 *
 * A test file holds one at its top and hands it to whatever it decodes, exports
 * or writes. A test that registers something of its own makes registries of its
 * own, so what it adds reaches no other test.
 */
export function builtInRegistries(): BackendRegistries {
  const registries = createBackendRegistries();
  activateCore(registries);
  activateBackend(registries);
  return registries;
}
