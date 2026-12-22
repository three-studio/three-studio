import { activateCore, createCoreRegistries, type CoreRegistries } from '@three-studio/core';

/** Core's registries, filled as the desktop app's main fills them, for whatever a test reads or writes. */
export function builtInRegistries(): CoreRegistries {
  const registries = createCoreRegistries();
  activateCore(registries);
  return registries;
}
