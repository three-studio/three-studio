import { activateCore } from '@three-studio/core';
import { activateBackend, createBackendRegistries, type BackendRegistries } from '@three-studio/project';
import * as scriptingBackend from '@three-studio/scripting/backend';
import * as scriptingCore from '@three-studio/scripting/core';

/** What a project is opened with, scripts in it, activated as the desktop main's root and the command line's do. */
export function backendRegistries(): BackendRegistries {
  const registries = createBackendRegistries();
  activateCore(registries);
  scriptingCore.activate(registries);
  activateBackend(registries);
  scriptingBackend.activate(registries);
  return registries;
}
