import type { StudioBridge } from '@three-studio/host-api';
import type { OverlayStack } from '@three-studio/ui';
import type { ViewportRegistries } from '../viewport/viewportRegistries';
import { createAudioService } from './audio';
import { createAssetsService } from './createAssetsService';
import { createPlayService } from './createPlayService';
import { createProjectService } from './createProjectService';
import { createDevicesService } from './devices';
import { createImportService } from './import';
import { createLayoutService } from './layout';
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
  const scripts = createScriptsService(host);
  const assets = createAssetsService(registries, host);
  const project = createProjectService(registries, host, assets, scripts, () => services);
  const services: EditorServices = {
    host,
    overlays,
    scripts,
    assets,
    project,
    import: createImportService(host, assets),
    audio: createAudioService(assets.resolver),
    devices: createDevicesService(host),
    layout: createLayoutService(host),
    shortcuts: createShortcutsService(host),
    ui: createUiService(),
    play: createPlayService(registries, { project, assets }),
    viewport: createViewportService(registries, () => services),
  };
  return services;
}
