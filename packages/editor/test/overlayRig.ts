import { noOverrides, type ComponentTypeId, type EntityId, type Registry, type SceneDoc } from '@three-studio/core';
import { SceneBinder } from '@three-studio/runtime/SceneBinder';
import { AssetCache } from '@three-studio/runtime/assets/AssetCache';
import { NULL_ASSET_RESOLVER } from '@three-studio/runtime/assets/AssetResolver';
import { StudioTime } from '@three-studio/runtime/time/StudioTime';
import { CameraClaims } from '@three-studio/runtime/world/cameras';
import { SunService } from '@three-studio/runtime/world/sun';
import { PerspectiveCamera, type Object3D } from 'three/webgpu';
import type { EntityOverlay } from '../src/components/registry';
import type { EditorRegistries } from '../src/registries';
import { createConsoleService, type ConsoleService } from '../src/services/console';
import { ViewportOverlay } from '../src/viewport/overlay/ViewportOverlay';

export const CAMERA_HEIGHT = 800;

/** The overlay, its binder and a camera, all synced to one scene; the registered overlays unless a test hands its own. */
export function mountOverlay(
  registries: EditorRegistries,
  scene: SceneDoc,
  overlays: Registry<ComponentTypeId, EntityOverlay> = registries.overlays,
  console: ConsoleService = createConsoleService(),
): {
  overlay: ViewportOverlay;
  binder: SceneBinder;
  camera: PerspectiveCamera;
  /** Re-runs a frame: the binder, then the overlay, as the viewport does. */
  frame: (next?: SceneDoc, selection?: readonly EntityId[]) => void;
} {
  const binder = new SceneBinder({
    time: new StudioTime(),
    cameras: new CameraClaims(),
    sun: new SunService(),
    registries,
    assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
    // The viewport's own settings, so these read the binder the editor builds.
    settings: noOverrides(),
  });
  const overlay = new ViewportOverlay(binder, overlays, console);
  const camera = new PerspectiveCamera(60, 1.5, 0.1, 1000);
  camera.position.set(0, 0, 10);

  let current = scene;
  const frame = (next?: SceneDoc, selection: readonly EntityId[] = []): void => {
    current = next ?? current;
    binder.sync(current);
    overlay.sync(current, undefined);
    overlay.update(current, selection, camera, CAMERA_HEIGHT, true);
  };

  frame();
  return { overlay, binder, camera, frame };
}

/** What the overlay draws on the entities selected, one per component that annotates. */
export const annotations = (overlay: ViewportOverlay): readonly Object3D[] => overlay.annotations.children;
