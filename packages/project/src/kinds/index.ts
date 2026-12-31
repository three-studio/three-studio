import type { AssetKindBackend } from './kindBackend';
import { textureBackend } from './texture';

/**
 * The kernel's parts. The kind that has none, a prefab, is read whole by its
 * definition, loaded as it is, and ships as its document.
 */
export const KERNEL_KIND_BACKENDS: readonly AssetKindBackend[] = [textureBackend];
