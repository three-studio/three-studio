import { combineDisposables, fixedId, type Disposable } from '@three-studio/core';
import { Axis3d, Box, ChartNoAxesColumn, Grid3x3, Timer } from 'lucide-react';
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
import { KERNEL_ASSET_KIND_VIEWS } from './assets/kindViews';
import { audioService } from './audio/service';
import { AuditionVolume } from './audio/toolbar';
import { audioView } from './audio/view';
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
import {
  VIEW_COMMANDS,
  toggleAnimated,
  toggleGizmos,
  toggleGrid,
  togglePhysicsDebug,
  toggleStats,
} from './commands/viewCommands';
import type { AddMenuGroup, EntityOverlay } from './components/registry';
import type { PaneExtension } from './inspector/fields';
import { ToolGroup } from './panels/EditToolbar';
import { KERNEL_PANELS } from './panels';
import { KERNEL_DECORATIONS, KERNEL_ROW_BUTTONS } from './panels/hierarchyContributions';
import { RunningGame } from './panels/PlayBar';
import {
  CaptureHint,
  PausedBadge,
  PrefabModeBar,
  SceneProblems,
  StartingPill,
  ViewportStats,
} from './panels/stageItems';
import type { EditorRegistries, ToolbarItem } from './registries';
import { BackendChip } from './shell/BackendChip';
import { DeviceButton } from './shell/DeviceButton';
import { LayoutButton } from './shell/LayoutButton';
import { MENU_BAR, MENU_SECTIONS } from './shell/menus';
import { KERNEL_SETTINGS_CATEGORIES } from './settings/categories';
import { EngineVersion, SelectionCount } from './shell/StatusBar';
import { Transport } from './shell/Transport';
import { TRANSFORM_TOOLS } from './tools/transformTools';
import { physicsDebugOverlay } from './viewport/PhysicsDebug';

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
 * What the kernel's bars hold. A command's button where the command says it
 * all; a control of its own where its geometry or its widget is the point.
 */
const TOOLBAR_ITEMS: readonly ToolbarItem[] = [
  { id: fixedId('toolbarItem', 'transport'), place: 'main.centre', order: 10, show: { component: Transport } },
  { id: fixedId('toolbarItem', 'devices'), place: 'main.beside', order: 10, show: { component: DeviceButton } },
  { id: fixedId('toolbarItem', 'backend'), place: 'main.end', order: 10, show: { component: BackendChip } },
  { id: fixedId('toolbarItem', 'layouts'), place: 'main.end', order: 20, show: { component: LayoutButton } },
  { id: fixedId('toolbarItem', 'tools'), place: 'edit.tools', order: 10, show: { component: ToolGroup } },
  { id: fixedId('toolbarItem', 'gizmos'), place: 'edit.view', order: 10, show: { command: toggleGizmos.id, icon: Axis3d } },
  { id: fixedId('toolbarItem', 'grid'), place: 'edit.view', order: 20, show: { command: toggleGrid.id, icon: Grid3x3 } },
  { id: fixedId('toolbarItem', 'animate'), place: 'edit.view', order: 30, show: { command: toggleAnimated.id, icon: Timer } },
  { id: fixedId('toolbarItem', 'edit.stats'), place: 'edit.view', order: 40, show: { command: toggleStats.id, icon: ChartNoAxesColumn } },
  { id: fixedId('toolbarItem', 'running'), place: 'play.status', order: 10, show: { component: RunningGame } },
  {
    id: fixedId('toolbarItem', 'physics'),
    place: 'play.view',
    order: 10,
    // The Collider's icon, on Rapier's view of the colliders.
    show: {
      command: togglePhysicsDebug.id,
      icon: Box,
      hint: "Rapier's debug view: colliders, bodies and joints, as the solver holds them",
    },
  },
  // Where the edit view has it, the last of the right-hand group: the swap at
  // the press of Play and at Stop leaves it under the pointer.
  { id: fixedId('toolbarItem', 'play.stats'), place: 'play.view', order: 20, show: { command: toggleStats.id, icon: ChartNoAxesColumn } },
  { id: fixedId('toolbarItem', 'auditionVolume'), place: 'project.view', order: 10, show: { component: AuditionVolume } },
  { id: fixedId('toolbarItem', 'selectionCount'), place: 'status.start', order: 10, show: { component: SelectionCount } },
  { id: fixedId('toolbarItem', 'engineVersion'), place: 'status.end', order: 10, show: { component: EngineVersion } },
  // Over the stage, where each has always been; each decides from the stage whether it shows.
  { id: fixedId('toolbarItem', 'prefabMode'), place: 'stage.bar', order: 10, show: { component: PrefabModeBar } },
  { id: fixedId('toolbarItem', 'sceneProblems'), place: 'stage.topLeft', order: 10, show: { component: SceneProblems } },
  { id: fixedId('toolbarItem', 'paused'), place: 'stage.top', order: 10, show: { component: PausedBadge } },
  { id: fixedId('toolbarItem', 'stage.stats'), place: 'stage.topRight', order: 10, show: { component: ViewportStats } },
  { id: fixedId('toolbarItem', 'starting'), place: 'stage.centre', order: 10, show: { component: StartingPill } },
  { id: fixedId('toolbarItem', 'captureHint'), place: 'stage.bottom', order: 10, show: { component: CaptureHint } },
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
 * Registers the kernel's commands, menus, toolbar items, panels, viewport
 * tools, panes, Add menu groups, viewport overlays, world overlays, the Hierarchy's icons, decorations and row
 * buttons, and the asset kinds' views. Disposing takes them out again.
 */
export function activateEditor(registries: EditorRegistries): Disposable {
  return combineDisposables([
    ...COMMANDS.map((command) => registries.commands.register(command)),
    ...MENU_BAR.map((menu) => registries.menuBar.register(menu)),
    ...MENU_SECTIONS.map((section) => registries.menuSections.register(section)),
    ...TOOLBAR_ITEMS.map((item) => registries.toolbar.register(item)),
    ...KERNEL_SETTINGS_CATEGORIES.map((category) => registries.settingsCategories.register(category)),
    ...KERNEL_PANELS.map((panel) => registries.panels.register(panel)),
    ...TRANSFORM_TOOLS.map((tool) => registries.tools.register(tool)),
    ...PANES.map((pane) => registries.panes.register(pane)),
    ...ADD_MENUS.map((group) => registries.addMenu.register(group)),
    ...OVERLAYS.map((overlay) => registries.overlays.register(overlay)),
    registries.worldOverlays.register(physicsDebugOverlay),
    ...HIERARCHY_ICONS.map((icon) => registries.icons.register(icon)),
    ...KERNEL_DECORATIONS.map((decoration) => registries.hierarchyDecorations.register(decoration)),
    ...KERNEL_ROW_BUTTONS.map((button) => registries.rowButtons.register(button)),
    ...KERNEL_ASSET_KIND_VIEWS.map((view) => registries.assetKindViews.register(view)),
    registries.assetKindViews.register(audioView),
    registries.windowServices.register(audioService),
  ]);
}
