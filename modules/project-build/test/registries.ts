import { activateCore } from '@three-studio/core';
import { activateBackend, createBackendRegistries, type BackendRegistries } from '@three-studio/project';
import * as projectBuildBackend from '@three-studio/project-build/backend';
import * as projectBuildCore from '@three-studio/project-build/core';

/** What a project is opened with, the build in it, activated as the desktop main's root and the command line's do. */
export function builtInRegistries(): BackendRegistries {
  const registries = createBackendRegistries();
  activateCore(registries);
  projectBuildCore.activate(registries);
  activateBackend(registries);
  projectBuildBackend.activate(registries);
  return registries;
}
