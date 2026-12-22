import { audioBackend } from './audio';
import type { AssetKindBackend } from './kindBackend';
import { modelBackend } from './model';
import { textureBackend } from './texture';

/**
 * The kernel's parts. The kinds that have none — a material, a prefab, a shader
 * — are read whole by their definition and loaded as they are.
 */
export const KERNEL_KIND_BACKENDS: readonly AssetKindBackend[] = [textureBackend, modelBackend, audioBackend];
