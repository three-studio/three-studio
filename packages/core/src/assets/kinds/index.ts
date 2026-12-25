import type { AssetKindDefinition } from '../kindDefinition';
import { materialKind, prefabKind, scriptKind, shaderKind } from './data';
import { modelKind } from './model';
import { textureKind } from './texture';

export {
  MATERIAL_ASSET_VERSION,
  materialKind,
  prefabKind,
  scriptKind,
  shaderKind,
  type MaterialSettings,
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
  prefabKind,
  shaderKind,
  scriptKind,
];
