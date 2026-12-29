import type { Disposable } from '@three-studio/core';
import type { BackendRegistries } from '@three-studio/project';
import { modelBackend } from './kind';

/* What a 3D scene is made of, the backend part: the smaller copy a model is loaded through, made where a project is open. */

/** Registers what the project asks of a model. Disposing takes it out again. */
export function activate(registries: BackendRegistries): Disposable {
  return registries.assetKindBackends.register(modelBackend);
}
