/*
 * The editor is a shell, not a component library: `Root` mounts the editor
 * window with its registries, and `App` is that window's chrome on its own. The chrome they render needs
 * `@three-studio/editor/styles.css` alongside them.
 */
export { App } from './App';
export { Root } from './Root';
/* What a window's composition root makes and fills, after core's and the runtime's. */
export { activateEditor } from './activate';
export { createEditorRegistries } from './registries';
export type {
  EditorRegistries,
  MenuBarMenu,
  MenuContent,
  MenuSection,
  SettingsCategory,
  ToolbarItem,
  ToolbarPlace,
} from './registries';
/* What a part's settings page and drawers are written with, the look of an input included. */
export { INPUT } from './settings/DerivedRow';
export { settingDrawer } from './settings/drawer';
export type { DrawerProps, SettingDrawer } from './settings/drawer';
export { CommandButton } from './shell/CommandButton';
/* What a module's panel is, and what it reads of its tab. */
export {
  CONSOLE_PANEL,
  HIERARCHY_PANEL,
  INSPECTOR_PANEL,
  PROJECT_PANEL,
  VIEWPORT_PANEL,
  usePanel,
} from './shell/panel';
export type { Panel, PanelPlace, PanelState } from './shell/panel';
/* What a module's viewport tool is, what it is handed, and what it answers. */
export { selectOnClick } from './tools/tool';
export type { ToolView, ViewportTool } from './tools/tool';
export type { GizmoMode, SurfaceHit, ToolHandlers, ToolPointer } from './viewport/toolSurface';
/* What a module lays over the running game, and the toggle made from it. */
export { overlayToggle } from './commands/viewCommands';
export type { OverlayDrawing, WorldOverlay } from './viewport/worldOverlays';
/* What an item over the Viewport's stage reads, and what one of the stats box draws. */
export { useStage } from './panels/stage';
export type { StageState } from './panels/stage';
export { StatsLine } from './panels/StatsLine';
export type {
  DecorationContext,
  HierarchyDecoration,
  HierarchyRow,
  RowButton,
  RowDecoration,
} from './panels/hierarchyContributions';
export type { ViewState } from './viewport/viewState';
/* What a module's code is contained under, and the icon it hands the editor. */
export type { Contribution, LogLevel, LogLine } from './services/console';
export type { Icon } from '@three-studio/ui';
/* How an asset kind shows in the editor. */
export type { AssetKindView, DropTarget } from './assets/kindView';
export { formatDuration } from './import/preview/facts';
export type { PreviewAction, PreviewFacts } from './import/preview/facts';
export { previewUrl } from './import/preview/PreviewSurface';
export type { PreviewSource, PreviewSurface } from './import/preview/PreviewSurface';
/* What a kind's view places on a drop: a template, at the point or under the parent dropped on. */
export { placeTemplate } from './commands/placeEntity';
export { ToolbarGroup } from './shell/ToolbarGroup';
export { commandSnapshot, toolbarItems } from './shell/toolbars';
export {
  ADD_MENU,
  EDIT_MENU,
  FILE_MENU,
  HIERARCHY_ROW_MENU,
  LAYOUTS_MENU,
  SCENE_ELSEWHERE_MENU,
  SCENE_MENU,
  SCENE_OPEN_MENU,
  WINDOW_MENU,
  buildMenu,
} from './shell/menus';
/* What Play runs, and so what a game shown elsewhere must. */
export { readPlayInputs } from './viewport/PlaySession';
export type { PlayInputs } from './services/play';
/* What a call to the host said when it failed, and the system's words for its file manager. */
export { ipcErrorMessage } from './commands/ipcError';
export { showInFileManagerLabel } from './platform';
/* What the root makes from them for an editor window, and hands `Root`. */
export { createEditorServices } from './services/createEditorServices';
export type { EditorServices } from './services/services';
export type { ReadonlyStore } from './services/store';
export { reloadedSince } from './services/assets';
/* Moves with the structure of the document shown, never with a value: what a component follows a scene by. */
export { selectStructureRevision } from './services/documents';
/* Whether the window holds edits its files do not: what a command that reads the files has to say. */
export { selectWindowUnsaved } from './services/documents';
/* What a dialog of a module's saves the settings it edits with, the project's and the application's. */
export { saveSettings } from './services/settings';
export { useServices } from './servicesContext';
/* What a module's own toolbar component asks a command and runs it against. */
export { useEditorContext } from './useEditorContext';
/* What a module makes once for each window, beside the kernel's services. */
export { defineWindowService } from './services/defineWindowService';
export type { WindowServiceDefinition } from './services/defineWindowService';
export type { PlayAnswer, WindowService } from './services/windowService';
/* What a component type's editor part registers, in the kernel or in a module. */
export type { AddMenuEntry, AddMenuGroup, EntityMarker, EntityOverlay, HierarchyIcon } from './components/registry';
export { extendPane } from './inspector/fields';
export type { PaneExtension } from './inspector/fields';
/* A row of a pane for a field declared outside its type's schema: its control, and what an asset or an entity one offers. */
export { assetChoices, entityChoices, specFor } from './inspector/declaredFields';
/* What a pane's action writes a component with: one undo step, on the document the window shows. */
export { setComponentNestedField } from './commands/sceneCommands';
export { annotation } from './viewport/overlay/ComponentHelper';
export type { ComponentHelper, HelperHandle } from './viewport/overlay/ComponentHelper';
/* What a module's command hands over to open a dialog of its own (`ctx.services.ui.openDialog`). */
export type { EditorDialog } from './services/ui';
/* What a module's editor part declares a gesture with, reads it against, and runs one on the entities a pane is of. */
export { contextFor, defineCommand } from './commands/command';
export type { Command, EditorContext } from './commands/command';
