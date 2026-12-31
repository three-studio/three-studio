import { activateCore } from '@three-studio/core';
import { activateBackend, createBackendRegistries, type BackendRegistries } from '@three-studio/project';
import * as render3dBackend from '@three-studio/render3d/backend';
import * as render3dCore from '@three-studio/render3d/core';

/** What a project is opened with, the module's in it, activated as the desktop main's root and the command line's do. */
export function backendRegistries(): BackendRegistries {
  const registries = createBackendRegistries();
  activateCore(registries);
  render3dCore.activate(registries);
  activateBackend(registries);
  render3dBackend.activate(registries);
  return registries;
}
