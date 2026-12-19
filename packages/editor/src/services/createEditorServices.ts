import type { StudioBridge } from '@three-studio/host-api';
import type { OverlayStack } from '@three-studio/ui';
import type { ViewportRegistries } from '../viewport/viewportRegistries';
import { createAudioService } from './audio';
import { createAssetsService } from './createAssetsService';
import { createConsoleService } from './console';
import { createPlayService } from './createPlayService';
import { createProjectService } from './createProjectService';
import { createDevicesService } from './devices';
import { createDialogsService } from './dialogs';
import { createImportService } from './import';
import { createLayoutService } from './layout';
import { createNotificationsService } from './notifications';
import { createScriptsService } from './scripts';
import { createShortcutsService } from './createShortcutsService';
import type { EditorServices } from './services';
import { createUiService } from './ui';
import { createViewportService } from './viewport';

/**
 * An editor window's services, from its registries, the host's client and its
 * overlay stack. Called once, by the window's root, before the first render.
 *
 * Made in the order they depend on one another, the viewport last: it is made
 * with all the others, itself included. The project's save and the viewport
 * are handed the whole object as a function, read long after it is made.
 */
export function createEditorServices(
  registries: ViewportRegistries,
  host: StudioBridge,
  overlays: OverlayStack,
): EditorServices {
  const notifications = createNotificationsService();
  const console = createConsoleService();
  const scripts = createScriptsService(host);
  const assets = createAssetsService(registries, host);
  const project = createProjectService(registries, host, assets, scripts, notifications, () => services);
  const services: EditorServices = {
    host,
    overlays,
    notifications,
    dialogs: createDialogsService(),
    console,
    scripts,
    assets,
    project,
    import: createImportService(host, assets, notifications),
    audio: createAudioService(assets.resolver),
    devices: createDevicesService(host, console),
    layout: createLayoutService(host),
    shortcuts: createShortcutsService(host),
    ui: createUiService(),
    play: createPlayService(registries, { project, assets, notifications }),
    viewport: createViewportService(registries, () => services),
  };
  return services;
}
