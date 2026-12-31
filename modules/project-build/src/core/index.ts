import { combineDisposables, type CoreRegistries, type Disposable } from '@three-studio/core';
import { BUILD_SETTINGS } from './settings';

/* Building a project's game, the core part: what a build is made from, saved with the project. */

/** Registers the build profiles and the one that is active. Disposing takes them out again. */
export function activate(registries: CoreRegistries): Disposable {
  return combineDisposables(BUILD_SETTINGS.map((setting) => registries.settings.register(setting)));
}

export { basePathProblem, normalizeBasePath } from './basePath';
export { buildActiveProfile, buildProfiles, missingProfile } from './settings';
export type { BuildProfile, BuildTargetId } from './settings';
