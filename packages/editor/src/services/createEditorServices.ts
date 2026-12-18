import type { StudioBridge } from '@three-studio/host-api';
import type { OverlayStack } from '@three-studio/ui';
import type { ViewportRegistries } from '../viewport/viewportRegistries';
import { createPlayService } from './createPlayService';
import type { EditorServices } from './services';
import { createViewportService } from './viewport';

/**
 * An editor window's services, from its registries, the host's client and its
 * overlay stack. Called once, by the window's root, before the first render.
 *
 * Made in the order they depend on one another, the viewport last: it is made
 * with all the others, itself included.
 */
export function createEditorServices(
  registries: ViewportRegistries,
  host: StudioBridge,
  overlays: OverlayStack,
): EditorServices {
  const services: EditorServices = {
    host,
    overlays,
    play: createPlayService(registries),
    viewport: createViewportService(registries, () => services),
  };
  return services;
}
