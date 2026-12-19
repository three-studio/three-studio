import { combineDisposables, type Disposable } from '@three-studio/core';
import { menu as audioListenerMenu } from './components/audioListener/menu';
import { overlay as audioListenerOverlay } from './components/audioListener/overlay';
import { pane as audioSourcePane } from './components/audioSource/pane';
import { menu as audioSourceMenu } from './components/audioSource/menu';
import { overlay as audioSourceOverlay } from './components/audioSource/overlay';
import { menu as cameraMenu } from './components/camera/menu';
import { overlay as cameraOverlay } from './components/camera/overlay';
import { pane as colliderPane } from './components/collider/pane';
import { overlay as colliderOverlay } from './components/collider/overlay';
import { overlay as jointOverlay } from './components/joint/overlay';
import { menu as lightMenu } from './components/light/menu';
import { overlay as lightOverlay } from './components/light/overlay';
import { pane as meshPane } from './components/mesh/pane';
import { menu as meshMenu } from './components/mesh/menu';
import { overlay as meshOverlay } from './components/mesh/overlay';
import { pane as modelPane } from './components/model/pane';
import { overlay as modelOverlay } from './components/model/overlay';
import { overlay as playerControllerOverlay } from './components/playerController/overlay';
import { pane as prefabInstancePane } from './components/prefabInstance/pane';
import { overlay as prefabInstanceOverlay } from './components/prefabInstance/overlay';
import { overlay as rigidbodyOverlay } from './components/rigidbody/overlay';
import { pane as scriptPane } from './components/script/pane';
import { overlay as scriptOverlay } from './components/script/overlay';
import { pane as waterPane } from './components/water/pane';
import { menu as waterMenu } from './components/water/menu';
import { overlay as waterOverlay } from './components/water/overlay';
import { HIERARCHY_ICONS } from './components/icons';
import { ASSET_COMMANDS } from './commands/assetCommands';
import type { Command } from './commands/command';
import { DEVICE_COMMANDS } from './commands/deviceCommands';
import { EDIT_COMMANDS } from './commands/editCommands';
import { EXPORT_COMMANDS } from './commands/exportCommands';
import { MODEL_COMMANDS } from './commands/modelCommands';
import { PLAY_COMMANDS } from './commands/playCommands';
import { PREFAB_COMMANDS } from './commands/prefabCommands';
import { PROJECT_COMMANDS } from './commands/projectCommands';
import { SCENE_FILE_COMMANDS } from './commands/sceneFileCommands';
import { VIEW_COMMANDS } from './commands/viewCommands';
import type { AddMenuGroup, EntityOverlay } from './components/registry';
import type { PaneExtension } from './inspector/fields';
import type { EditorRegistries } from './registries';
import { MENU_BAR, MENU_SECTIONS } from './shell/menus';

/*
 * The kernel's editor parts, listed, and the one function that registers them.
 *
 * Each list is in the order core registers the types, which is the order an
 * entity's components are read in. Only the Add menu's shows: two types that
 * name one submenu are listed in it in this order, the audio source above the
 * listener.
 */

/**
 * The kernel's gestures, family by family. Their order is the palette's: the
 * families that were there first in theirs, the project's and the view's —
 * rows of the menus until they became commands — after them, and a module's
 * after them all.
 */
const COMMANDS: readonly Command[] = [
  ...EDIT_COMMANDS,
  ...SCENE_FILE_COMMANDS,
  ...ASSET_COMMANDS,
  ...PREFAB_COMMANDS,
  ...MODEL_COMMANDS,
  ...EXPORT_COMMANDS,
  ...PLAY_COMMANDS,
  ...DEVICE_COMMANDS,
  ...PROJECT_COMMANDS,
  ...VIEW_COMMANDS,
];

/**
 * What each kernel type adds to the pane derived from its fields. A type that
 * needs nothing more registers nothing.
 */
const PANES: readonly PaneExtension[] = [
  meshPane,
  modelPane,
  colliderPane,
  audioSourcePane,
  scriptPane,
  prefabInstancePane,
  waterPane,
];

/** What "Add" creates. A type that is only ever attached to an entity — a collider, a script — offers nothing. */
const ADD_MENUS: readonly AddMenuGroup[] = [
  meshMenu,
  lightMenu,
  cameraMenu,
  audioSourceMenu,
  audioListenerMenu,
  waterMenu,
];

/** What each type draws in the viewport. Every type answers: whether it draws geometry decides its marker. */
const OVERLAYS: readonly EntityOverlay[] = [
  meshOverlay,
  modelOverlay,
  lightOverlay,
  cameraOverlay,
  rigidbodyOverlay,
  colliderOverlay,
  jointOverlay,
  audioSourceOverlay,
  audioListenerOverlay,
  scriptOverlay,
  prefabInstanceOverlay,
  playerControllerOverlay,
  waterOverlay,
];

/**
 * Registers the kernel's commands, menus, panes, Add menu groups, viewport
 * overlays and Hierarchy icons. Disposing takes them out again.
 */
export function activateEditor(registries: EditorRegistries): Disposable {
  return combineDisposables([
    ...COMMANDS.map((command) => registries.commands.register(command)),
    ...MENU_BAR.map((menu) => registries.menuBar.register(menu)),
    ...MENU_SECTIONS.map((section) => registries.menuSections.register(section)),
    ...PANES.map((pane) => registries.panes.register(pane)),
    ...ADD_MENUS.map((group) => registries.addMenu.register(group)),
    ...OVERLAYS.map((overlay) => registries.overlays.register(overlay)),
    ...HIERARCHY_ICONS.map((icon) => registries.icons.register(icon)),
  ]);
}
