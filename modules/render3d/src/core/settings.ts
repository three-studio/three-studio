import { RENDERING_CATEGORY, defineSetting, fixedId } from '@three-studio/core';

/* What a project says of its shadows and its batches: the last rows of the Rendering page, under the kernel's own. */

/** Per light. Square, powers of two; 4096 is four times the memory of 2048. */
export const renderingShadowMapSize = defineSetting({
  id: fixedId('setting', 'rendering.shadowMapSize'),
  scope: 'project',
  category: RENDERING_CATEGORY,
  hint: 'Per light. 4096 is four times the memory of 2048.',
  field: {
    type: 'enum',
    label: 'Shadow map size',
    default: '2048',
    options: [
      { value: '512', label: '512 × 512' },
      { value: '1024', label: '1024 × 1024' },
      { value: '2048', label: '2048 × 2048' },
      { value: '4096', label: '4096 × 4096' },
    ],
  },
});

/**
 * Draw what a scene holds still as one `BatchedMesh` per material.
 *
 * A project setting rather than a flag each view sets for itself: the editor
 * viewport and the running game have to answer this the same way. They used to
 * hold two defaults instead, and agreed by accident. Worth agreeing about,
 * because a batch is not only a draw call saved: it gives up whole-object
 * frustum culling, sorting, and per-instance culling as soon as anything casts
 * a shadow — see `MeshBatcher`. A viewport that batches while the game does not
 * shows something the game will not do.
 */
export const renderingBatching = defineSetting({
  id: fixedId('setting', 'rendering.batching'),
  scope: 'project',
  category: RENDERING_CATEGORY,
  hint: 'Draws what stays still as one mesh per material.',
  field: { type: 'boolean', label: 'Batching', default: true },
});
