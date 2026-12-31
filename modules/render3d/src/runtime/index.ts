import { combineDisposables, type Disposable } from '@three-studio/core';
import type { RuntimeRegistries } from '@three-studio/runtime';
import { batches } from './batches';
import { cameraSystem } from './camera/system';
import { lightSystem } from './light/system';
import { modelLoader } from './loader';
import { materials } from './materials';
import { meshSystem } from './mesh/system';
import { modelSystem } from './model/system';

/*
 * What a 3D scene is made of, the runtime part: how its meshes, models, lights
 * and cameras are built and kept up to date, the materials they share, what is
 * drawn in one call, and how a model's file loads.
 */

/** Registers the systems, the two drawings and the model loader. Disposing takes them out again. */
export function activate(registries: RuntimeRegistries): Disposable {
  return combineDisposables([
    registries.assetLoaders.register(modelLoader),
    registries.systems.register(meshSystem),
    registries.systems.register(modelSystem),
    registries.systems.register(lightSystem),
    registries.systems.register(cameraSystem),
    registries.drawings.register(materials),
    registries.drawings.register(batches),
  ]);
}

export { buildGeometry, geometryKeyOf } from './geometry';
export { holdModel, modelShape, type ModelHold, type ModelNodeRef } from './model/hold';
export type { ModelShape } from './model/nodes';
export { disposeModel } from './model/resources';
export { loadModelFromUrl } from './readers';
export type { LoadedModel } from './readers/loaded';
export { sunOf } from './sun';
export type { SunService, SunSource } from './sun';
