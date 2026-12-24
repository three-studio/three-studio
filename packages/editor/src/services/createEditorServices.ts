import type { PanelId, Registry, WindowServiceId } from '@three-studio/core';
import type { StudioBridge } from '@three-studio/host-api';
import type { OverlayStack } from '@three-studio/ui';
import type { Panel } from '../shell/panel';
import type { ViewportRegistries } from '../viewport/viewportRegistries';
import type { CommandKeys, ToolKey } from './shortcuts';
import { createAssetsService } from './createAssetsService';
import { createConsoleService } from './console';
import { contained } from './contained';
import { createPlayService } from './createPlayService';
import { createProjectService } from './createProjectService';
import type { WindowServiceDefinition } from './defineWindowService';
import { createDevicesService } from './devices';
import { createDialogsService } from './dialogs';
import { createDocumentsService } from './documents';
import { createImportService } from './import';
import { createLayoutService } from './layout';
import { createNotificationsService } from './notifications';
import { createScriptsService } from './scripts';
import { createSettingsService } from './settings';
import { createShortcutsService } from './createShortcutsService';
import type { EditorServices } from './services';
import { createUiService } from './ui';
import { createViewportService } from './viewport';
import type { WindowService } from './windowService';

/**
 * An editor window's services, from its registries, the host's client and its
 * overlay stack. Called once, by the window's root, before the first render.
 *
 * Made in the order they depend on one another, the viewport last of the
 * kernel's: it is made with all the others, itself included, and handed the
 * whole object as a function, read long after it is made. The modules' come
 * after them all, each contained: one that throws is said in the Console, and
 * costs what its module does in the window, never the window. The documents come after Play, whose
 * state is their lock, and before the project, which loads, saves and replaces
 * them, asking through the dialogs and stopping Play on a switch.
 */
export function createEditorServices(
  /**
   * The commands read for their keys alone, so no service names a command:
   * the commands are handed the services, and the types would close a loop.
   * The panels, for the layouts to be read against and a panel to open in its
   * place; the tools for their keys, as the commands are.
   */
  registries: ViewportRegistries & {
    readonly commands: { values(): readonly CommandKeys[] };
    readonly tools: { values(): readonly ToolKey[] };
    readonly panels: Registry<PanelId, Panel>;
    readonly windowServices: Registry<WindowServiceId, WindowServiceDefinition>;
  },
  host: StudioBridge,
  overlays: OverlayStack,
): EditorServices {
  const notifications = createNotificationsService();
  const console = createConsoleService();
  const settings = createSettingsService(registries, console, host);
  const scripts = createScriptsService(host);
  const assets = createAssetsService(registries, host);
  const play = createPlayService({ assets, notifications });
  const documents = createDocumentsService({ registries, play, assets, notifications });
  const dialogs = createDialogsService();
  const project = createProjectService(registries, host, { settings, assets, scripts, notifications, documents, dialogs, play });
  const contributed: WindowService[] = [];
  const services: EditorServices = {
    host,
    overlays,
    notifications,
    dialogs,
    console,
    settings,
    scripts,
    assets,
    play,
    documents,
    project,
    import: createImportService(registries, host, assets, notifications, console),
    devices: createDevicesService(host, console),
    layout: createLayoutService(host, registries.panels),
    shortcuts: createShortcutsService(host, settings, registries.commands.values(), registries.tools.values()),
    ui: createUiService(documents),
    viewport: createViewportService(registries, () => services),
    contributed,
  };
  for (const definition of registries.windowServices.values()) {
    const service = contained(console, { kind: 'window service', id: definition.id }, () => definition.make(services), null);
    if (service !== null) contributed.push(service);
  }
  return services;
}
