import { activateCore, createCoreRegistries, type CoreRegistries } from '@three-studio/core';
import type { ProjectHost } from '@three-studio/project';

/**
 * Core's registries with the kernel's built-ins in them, as the desktop main
 * makes them: what the harness decodes, writes and exports a project through
 * when it does so itself, outside the editor it measures.
 */
export function builtInRegistries(): CoreRegistries {
  const registries = createCoreRegistries();
  activateCore(registries);
  return registries;
}

/**
 * What the harness gives a project it opens itself: those registries, and for
 * one it exports, the repository its player was built in.
 */
export function projectHost(repo?: string): ProjectHost {
  return { registries: builtInRegistries(), playerRoots: repo === undefined ? [] : [repo], onAssetsChanged: () => undefined };
}
