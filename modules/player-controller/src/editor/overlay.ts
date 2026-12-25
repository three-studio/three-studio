import type { EntityOverlay } from '@three-studio/editor';

export const overlay: EntityOverlay = {
  id: 'playerController',
  // A controller moves what it is attached to; it draws nothing itself.
  drawsGeometry: false,
  /*
   * No marker. A controller sits on the thing the player *is*, which is a
   * capsule or a model and clickable already.
   */
  marker: null,
  helper: null,
};
