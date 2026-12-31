import type { ComponentTypeId, EntityId, Registry, SceneDoc } from '@three-studio/core';
import { SceneBinder } from '@three-studio/runtime/SceneBinder';
import { PerspectiveCamera, type Object3D } from 'three/webgpu';
import { binderOptions } from '../../runtime/test/binders';
import type { EntityOverlay } from '../src/components/registry';
import type { EditorRegistries } from '../src/registries';
import { createConsoleService, type ConsoleService } from '../src/services/console';
import { Picker } from '../src/viewport/Picker';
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
  const binder = new SceneBinder(binderOptions(registries, { mode: 'edit' }));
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

/** A canvas 800 by 600, since a pick works in client coordinates. */
export const RECT: DOMRect = {
  x: 0,
  y: 0,
  left: 0,
  top: 0,
  right: 800,
  bottom: 600,
  width: 800,
  height: 600,
  toJSON: () => ({}),
};

/** Dead centre of that canvas, which is where the camera is pointed: at the origin, from ten metres along +Z. */
export const CENTRE = { x: 400, y: 300 };

/** The picker over a scene as the edit view shows it, its markers drawn, whatever it may pick. */
export function pickerOn(
  registries: EditorRegistries,
  scene: SceneDoc,
  pickable: (entityId: string) => boolean = () => true,
): { picker: Picker; overlay: ViewportOverlay; camera: PerspectiveCamera; binder: SceneBinder } {
  const binder = new SceneBinder(binderOptions(registries, { mode: 'edit' }));
  const overlay = new ViewportOverlay(binder, registries.overlays, createConsoleService());
  const camera = new PerspectiveCamera(60, RECT.width / RECT.height, 0.1, 1000);
  camera.position.set(0, 0, 10);
  camera.updateMatrixWorld(true);

  binder.sync(scene);
  overlay.sync(scene, undefined);
  overlay.update(scene, [], camera, RECT.height, true);
  // As the frame that showed it left it: walked, and what its drawings make of it made.
  binder.root.updateMatrixWorld();
  binder.prepareDraw();

  return { picker: new Picker(binder, pickable, overlay.markers), overlay, camera, binder };
}
