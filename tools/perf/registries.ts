import { activateCore } from '@three-studio/core';
import { activateBackend, createBackendRegistries, type BackendRegistries, type ProjectHost } from '@three-studio/project';
import { everythingMeasured } from '../../test/bench/measured';

/** What the modules on disk register: read there, as the harness names none. */
const parts = (await everythingMeasured()).flatMap((measured) => measured.parts ?? []);

/**
 * The backend's registries with the kernel's built-ins and the modules' in
 * them, as the desktop main makes them: what the harness decodes, writes and
 * exports a project through when it does so itself, outside the editor it
 * measures.
 */
export function builtInRegistries(): BackendRegistries {
  const registries = createBackendRegistries();
  activateCore(registries);
  for (const part of parts) part.get('core')?.(registries);
  activateBackend(registries);
  for (const part of parts) part.get('backend')?.(registries);
  return registries;
}

/**
 * What the harness gives a project it opens itself: those registries, and for
 * one it exports, the repository its player was built in.
 */
export function projectHost(repo?: string): ProjectHost {
  return { registries: builtInRegistries(), playerRoots: repo === undefined ? [] : [repo], onAssetsChanged: () => undefined };
}
