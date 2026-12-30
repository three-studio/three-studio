import type { AddMenuGroup } from '@three-studio/editor';
import { createWaterEntity } from '@three-studio/water/core';

/** Beside what surrounds a scene, whose submenu it joins by its label: it is the *scene* rather than an object in it. */
export const menu: AddMenuGroup = {
  id: 'water',
  label: 'Environment',
  order: 5,
  entries: [{ label: 'Water', create: () => createWaterEntity() }],
};
