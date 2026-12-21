import type { ComponentTypeId, Registry, WorldOverlayId } from '@three-studio/core';
import type { RuntimeRegistries } from '@three-studio/runtime';
import type { EntityOverlay } from '../components/registry';
import type { WorldOverlay } from './worldOverlays';

/**
 * What the edit view and Play read of the window's registries: the runtime's,
 * and what each type draws over the scene in the edit view.
 *
 * Narrower than `EditorRegistries`, which extends it, and that is what it is
 * for. The window's services are handed to the pane extensions, and
 * `EditorRegistries` names the pane extensions: if the viewport — which the
 * services make — took `EditorRegistries`, the types alone would close a loop
 * from the registries through the panes, the services and the viewport back to
 * the registries. So everything a service reaches takes this, or
 * `RuntimeRegistries`, and only the views, the activation and the roots import
 * `EditorRegistries`.
 */
export interface ViewportRegistries extends RuntimeRegistries {
  readonly overlays: Registry<ComponentTypeId, EntityOverlay>;
  /** What the editor can lay over the running game, the kernel's Rapier view first. */
  readonly worldOverlays: Registry<WorldOverlayId, WorldOverlay>;
}
