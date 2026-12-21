import {
  DEVICES_CATEGORY,
  EDITOR_CATEGORY,
  PHYSICS_CATEGORY,
  PROJECT_CATEGORY,
  RENDERING_CATEGORY,
  SHORTCUTS_CATEGORY,
  devicesAddress,
  physicsLayers,
  scenesLoading,
  scenesPersistent,
  shortcutsBindings,
} from '@three-studio/core';
import type { SettingsCategory } from '../registries';
import { settingDrawer } from './drawer';
import { AddressDrawer } from './drawers/AddressDrawer';
import { LayersDrawer } from './drawers/LayersDrawer';
import { LoadingSceneDrawer } from './drawers/LoadingSceneDrawer';
import { PersistentScenesDrawer } from './drawers/PersistentScenesDrawer';
import { ProjectPage } from './drawers/ProjectPage';
import { ShortcutsPage } from './drawers/ShortcutsPage';

/** The kernel's pages of the settings view: the project's three, then Three Studio's. */
export const KERNEL_SETTINGS_CATEGORIES: readonly SettingsCategory[] = [
  {
    id: PROJECT_CATEGORY,
    label: 'Project',
    scope: 'project',
    order: 10,
    page: ProjectPage,
    drawers: [settingDrawer(scenesLoading, LoadingSceneDrawer), settingDrawer(scenesPersistent, PersistentScenesDrawer)],
  },
  { id: RENDERING_CATEGORY, label: 'Rendering', scope: 'project', order: 20 },
  { id: PHYSICS_CATEGORY, label: 'Physics', scope: 'project', order: 30, drawers: [settingDrawer(physicsLayers, LayersDrawer)] },
  { id: EDITOR_CATEGORY, label: 'Editor', scope: 'application', order: 10 },
  { id: DEVICES_CATEGORY, label: 'Devices', scope: 'application', order: 20, drawers: [settingDrawer(devicesAddress, AddressDrawer)] },
  { id: SHORTCUTS_CATEGORY, label: 'Shortcuts', scope: 'application', order: 30, drawers: [settingDrawer(shortcutsBindings, ShortcutsPage)] },
];
