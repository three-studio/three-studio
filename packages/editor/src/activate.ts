import { combineDisposables, fixedId, type Disposable } from '@three-studio/core';
import { Axis3d, ChartNoAxesColumn, FolderPlus, Grid3x3, Timer } from 'lucide-react';
import { icon as prefabInstanceIcon } from './components/prefabInstance/icon';
import { overlay as prefabInstanceOverlay } from './components/prefabInstance/overlay';
import { pane as prefabInstancePane } from './components/prefabInstance/pane';
import { KERNEL_ASSET_KIND_VIEWS } from './assets/kindViews';
import { ASSET_COMMANDS, newFolder } from './commands/assetCommands';
import type { Command } from './commands/command';
import { DEVICE_COMMANDS } from './commands/deviceCommands';
import { EDIT_COMMANDS } from './commands/editCommands';
import { EXPORT_COMMANDS } from './commands/exportCommands';
import { PLAY_COMMANDS } from './commands/playCommands';
import { PREFAB_COMMANDS } from './commands/prefabCommands';
import { PROJECT_COMMANDS } from './commands/projectCommands';
import { SCENE_FILE_COMMANDS } from './commands/sceneFileCommands';
import { VIEW_COMMANDS, toggleAnimated, toggleGizmos, toggleGrid, toggleStats } from './commands/viewCommands';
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
import { devices } from './services/devices';
import { DeviceButton } from './shell/DeviceButton';
import { LayoutButton } from './shell/LayoutButton';
import { liveReload } from './shell/liveReload';
import { MENU_BAR, MENU_SECTIONS } from './shell/menus';
import { KERNEL_SETTINGS_CATEGORIES } from './settings/categories';
import { EngineVersion, SelectionCount } from './shell/StatusBar';
import { Transport } from './shell/Transport';
import { TRANSFORM_TOOLS } from './tools/transformTools';

/* The kernel's editor parts, listed, and the one function that registers them. */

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
  // Where the edit view has it, the last of the right-hand group: the swap at
  // the press of Play and at Stop leaves it under the pointer.
  { id: fixedId('toolbarItem', 'play.stats'), place: 'play.view', order: 20, show: { command: toggleStats.id, icon: ChartNoAxesColumn } },
  { id: fixedId('toolbarItem', 'newFolder'), place: 'project.create', order: 10, show: { command: newFolder.id, icon: FolderPlus } },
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
 * Registers the kernel's commands, menus, toolbar items, panels, viewport
 * tools, the Hierarchy's decorations and row buttons, its asset kinds' views,
 * and what a window shows of a prefab's instance: its pane, its overlay and its
 * row's icon. Disposing takes them out again. It adds nothing to a scene, draws
 * nothing in the edit view and lays nothing over the running game: a module does.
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
    registries.windowServices.register(devices),
    registries.windowServices.register(liveReload),
    registries.panes.register(prefabInstancePane),
    registries.overlays.register(prefabInstanceOverlay),
    registries.icons.register(prefabInstanceIcon),
    ...KERNEL_DECORATIONS.map((decoration) => registries.hierarchyDecorations.register(decoration)),
    ...KERNEL_ROW_BUTTONS.map((button) => registries.rowButtons.register(button)),
    ...KERNEL_ASSET_KIND_VIEWS.map((view) => registries.assetKindViews.register(view)),
  ]);
}
