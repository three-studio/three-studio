import type { AssetKindDefinition } from '../kindDefinition';
import { prefabKind } from './prefab';
import { textureKind } from './texture';

export { prefabKind, type PrefabSettings } from './prefab';
export { textureKind, type TextureEncoding, type TextureSettings } from './texture';

/** The kernel's kinds. Where each stands among the others is its own `order`. */
export const KERNEL_ASSET_KINDS: readonly AssetKindDefinition[] = [textureKind, prefabKind];
