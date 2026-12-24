import type { AssetKindDefinition } from '../kindDefinition';
import { audioKind } from './audio';
import { materialKind, physicsMaterialKind, prefabKind, scriptKind, shaderKind } from './data';
import { modelKind } from './model';
import { textureKind } from './texture';

export { audioKind, type AudioSettings, type ClipFacts } from './audio';
export {
  MATERIAL_ASSET_VERSION,
  PHYSICS_MATERIAL_ASSET_VERSION,
  materialKind,
  physicsMaterialKind,
  prefabKind,
  scriptKind,
  shaderKind,
  type MaterialSettings,
  type PhysicsMaterialSettings,
  type PrefabSettings,
  type ScriptSettings,
  type ShaderSettings,
} from './data';
export { modelFormat, modelKind, type ModelFormat, type ModelSettings } from './model';
export { textureKind, type TextureEncoding, type TextureSettings } from './texture';

/** The kernel's kinds. Where each stands among the others is its own `order`. */
export const KERNEL_ASSET_KINDS: readonly AssetKindDefinition[] = [
  modelKind,
  textureKind,
  materialKind,
  physicsMaterialKind,
  prefabKind,
  shaderKind,
  audioKind,
  scriptKind,
];
