import { settingDrawer, type SettingsCategory } from '@three-studio/editor';
import { PHYSICS_CATEGORY, physicsLayers } from '@three-studio/physics/core';
import { LayersDrawer } from './LayersDrawer';

/** Physics' page of Project Settings, after the kernel's two. */
export const category: SettingsCategory = {
  id: PHYSICS_CATEGORY,
  label: 'Physics',
  scope: 'project',
  order: 30,
  drawers: [settingDrawer(physicsLayers, LayersDrawer)],
};
