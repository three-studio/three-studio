import { combineDisposables, type Disposable } from '@three-studio/core';
import type { BackendRegistries } from '@three-studio/project';
import { buildChannels } from './channels';

/* Building a project's game, the backend part: the build itself, where the project is open. */

/** Registers what the windows ask of the build. Disposing takes it out again. */
export function activate(registries: BackendRegistries): Disposable {
  return combineDisposables(buildChannels.map((channel) => registries.channels.register(channel)));
}

export { gameBuilder } from './gameBuilder';
export { verifyBuild } from './folder/buildFiles';
export type { BuildingHost } from './buildGame';
export type { BuildVerification } from './folder/buildFiles';
