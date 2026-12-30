import { activateCore } from '@three-studio/core';
import * as devicesBackend from '@three-studio/devices/backend';
import * as devicesCore from '@three-studio/devices/core';
import { activateBackend, createBackendRegistries, type BackendRegistries } from '@three-studio/project';

/** What a project is opened with, the devices in it, activated as the desktop main's root does. */
export function builtInRegistries(): BackendRegistries {
  const registries = createBackendRegistries();
  activateCore(registries);
  devicesCore.activate(registries);
  activateBackend(registries);
  devicesBackend.activate(registries);
  return registries;
}
