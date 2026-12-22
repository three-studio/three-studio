import { activateCore } from '@three-studio/core';
import { activateBackend, createBackendRegistries, type BackendRegistries } from '@three-studio/project';
import { activateDevices } from '../src/main/devices/channels';

/**
 * The desktop main's registries with the kernel's built-ins in them, as its
 * composition root makes them: core, the backend, and the app's own devices.
 *
 * A test file holds one at its top and hands it to whatever it decodes, exports
 * or writes. A test that registers something of its own makes registries of its
 * own, so what it adds reaches no other test.
 */
export function builtInRegistries(): BackendRegistries {
  const registries = createBackendRegistries();
  activateCore(registries);
  activateBackend(registries);
  activateDevices(registries);
  return registries;
}
