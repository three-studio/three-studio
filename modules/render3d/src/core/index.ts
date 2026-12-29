import { combineDisposables, type CoreRegistries, type Disposable } from '@three-studio/core';
import { cameraType } from './camera';
import type { CameraComponent } from './camera/schema';
import { FbxImporter, GltfImporter, MaterialImporter, ObjImporter, ShaderImporter } from './importers';
import { materialKind, modelKind, shaderKind } from './kinds';
import { lightType } from './light';
import type { LightComponent } from './light/schema';
import { meshType } from './mesh';
import type { MeshComponent } from './mesh/schema';
import { modelType } from './model';
import type { ModelComponent } from './model/schema';
import { renderingBatching, renderingShadowMapSize } from './settings';
import { starter } from './starter';

/*
 * What a 3D scene is made of, the core part: its meshes, its models, its lights
 * and the cameras it is seen through, the models, materials and shaders of a
 * project, and what a first scene shows.
 */

declare module '@three-studio/core' {
  interface ComponentTypes {
    mesh: MeshComponent;
    model: ModelComponent;
    light: LightComponent;
    camera: CameraComponent;
  }
}

/** Registers the component types, asset kinds, importers, settings and starter. Disposing takes them out again. */
export function activate(registries: CoreRegistries): Disposable {
  return combineDisposables([
    registries.components.register(meshType),
    registries.components.register(modelType),
    registries.components.register(lightType),
    registries.components.register(cameraType),
    registries.assetKinds.register(modelKind),
    registries.assetKinds.register(materialKind),
    registries.assetKinds.register(shaderKind),
    // glTF first of the models': the one a model starts from when no file says which.
    registries.importers.register(new GltfImporter()),
    registries.importers.register(new FbxImporter()),
    registries.importers.register(new ObjImporter()),
    registries.importers.register(new MaterialImporter()),
    registries.importers.register(new ShaderImporter()),
    registries.settings.register(renderingShadowMapSize),
    registries.settings.register(renderingBatching),
    registries.starters.register(starter),
  ]);
}

export { cameraType, lightType, materialKind, meshType, modelKind, modelType, renderingBatching, renderingShadowMapSize, shaderKind };
export { createCamera, createCameraEntity } from './camera/defaults';
export type { CameraComponent, CameraProjection } from './camera/schema';
export { createGeometry, geometryField, restingOffsetY, type GeometryDef, type GeometryKind } from './geometry';
export {
  MATERIAL_ASSET_VERSION,
  modelFormat,
  type MaterialSettings,
  type ModelFormat,
  type ModelSettings,
  type ShaderSettings,
} from './kinds';
export { createLight, createLightEntity } from './light/defaults';
export type { LightComponent, LightKind, ShadowSettings } from './light/schema';
export { createMaterial, materialFields, type MaterialDef, type MaterialSide } from './material';
export { createMeshComponent, createMeshEntity } from './mesh/defaults';
export type { MeshComponent } from './mesh/schema';
export { createModelEntity } from './model/defaults';
export type { ModelComponent } from './model/schema';
export { entitiesFromNodes, type ModelNode, type UnpackedEntity } from './unpack';
