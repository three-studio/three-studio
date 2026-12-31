import type { AddMenuGroup } from '@three-studio/editor';
import { createCameraEntity } from '@three-studio/render3d/core';

export const menu: AddMenuGroup = {
  id: 'camera',
  label: 'Camera',
  order: 3,
  entries: [
    { label: 'Perspective', create: () => createCameraEntity('perspective') },
    { label: 'Orthographic', create: () => createCameraEntity('orthographic') },
  ],
};
