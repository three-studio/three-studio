import type { Disposable } from '@three-studio/core';
import type { BackendRegistries } from '@three-studio/project';
import { audioBackend } from './kind';

/* Audio, the backend part: what a clip's file says of its settings, where a project is open. */

/** Registers what the project asks of a clip. Disposing takes it out again. */
export function activate(registries: BackendRegistries): Disposable {
  return registries.assetKindBackends.register(audioBackend);
}
