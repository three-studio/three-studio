import {
  createCameraEntity,
  createEntity,
  createLightEntity,
  createMeshEntity,
  type SceneDoc,
} from '@three-studio/core';
import { SceneBinder } from '@three-studio/runtime/SceneBinder';
import { BatchedMesh, PerspectiveCamera } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { close, nest, sceneWith } from '../../core/test/fixtures';
import { binderOptions } from '../../runtime/test/binders';
import { Picker } from '../src/viewport/Picker';
import { ViewportOverlay } from '../src/viewport/overlay/ViewportOverlay';
import { createConsoleService } from '../src/services/console';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();

/*
 * A click on a light has to select the light.
 *
 * That is the whole of what this feature is for, and it is the one part no
 * screenshot proves: a marker drawn in the right place and unclickable looks
 * exactly like a marker that works.
 */

/** A canvas 800 by 600, since `pick` works in client coordinates. */
const RECT: DOMRect = {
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

/** Dead centre of that canvas, which is where the camera is pointed. */
const CENTRE = { x: 400, y: 300 };

function stage(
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
  // As the frame that showed it left it, its batches formed.
  binder.root.updateMatrixWorld();
  binder.prepareDraw();

  return { picker: new Picker(binder, pickable, overlay.markers), overlay, camera, binder };
}

describe('picking a marker', () => {
  it('names the light a click landed on', () => {
    const light = createLightEntity('point');
    const { picker, camera } = stage(sceneWith([light]));

    expect(picker.pick(CENTRE.x, CENTRE.y, RECT, camera)).toBe(light.entity.id);
  });

  it('names a camera, which has no geometry either', () => {
    const camera = createCameraEntity();
    const { picker, camera: view } = stage(sceneWith([camera]));

    expect(picker.pick(CENTRE.x, CENTRE.y, RECT, view)).toBe(camera.entity.id);
  });

  it('lets a click through an entity carrying nothing at all', () => {
    // A bare entity earns no marker, so there is nothing at its origin to catch
    // the click — the wall behind it takes it. See `markerStyleFor`.
    const wall = createMeshEntity('box');
    wall.entity.transform.position = [0, 0, 5];
    wall.entity.transform.scale = [10, 10, 0.2];
    const { picker, camera } = stage(sceneWith([wall, createEntity('Rig')]));

    expect(picker.pick(CENTRE.x, CENTRE.y, RECT, camera)).toBe(wall.entity.id);
  });

  it('wins over the geometry behind it', () => {
    /*
     * Priority, not distance. A wall between the camera and a light would
     * otherwise take the click, leaving an icon that plainly says "here I am"
     * and refuses to be selected.
     */
    const wall = createMeshEntity('box');
    wall.entity.transform.position = [0, 0, 5];
    wall.entity.transform.scale = [10, 10, 0.2];
    const light = createLightEntity('point');
    const { picker, camera } = stage(sceneWith([wall, light]));

    expect(picker.pick(CENTRE.x, CENTRE.y, RECT, camera)).toBe(light.entity.id);
  });

  it('is skipped when the entity refuses to be picked', () => {
    // Locked, in the editor. Skipped rather than refused: the click falls
    // through to whatever is behind, which is what `pickable` means everywhere
    // else in this class.
    const wall = createMeshEntity('box');
    wall.entity.transform.position = [0, 0, 5];
    wall.entity.transform.scale = [10, 10, 0.2];
    const light = createLightEntity('point');
    const { picker, camera } = stage(
      sceneWith([wall, light]),
      (id) => id !== light.entity.id,
    );

    expect(picker.pick(CENTRE.x, CENTRE.y, RECT, camera)).toBe(wall.entity.id);
  });

  it('is skipped once the Gizmos toggle hides the overlay', () => {
    const scene = sceneWith([createLightEntity('point')]);
    const { picker, overlay, camera } = stage(scene);
    expect(picker.pick(CENTRE.x, CENTRE.y, RECT, camera)).toBeDefined();

    // Three's raycaster does not test `visible`, so hiding the group is only
    // half the answer — `pick` has to ask, and this is what proves it does.
    overlay.update(scene, [], camera, RECT.height, false);
    expect(picker.pick(CENTRE.x, CENTRE.y, RECT, camera)).toBeUndefined();
  });
});

describe('what the overlay did not change', () => {
  it('still picks a mesh with nothing in front of it', () => {
    const box = createMeshEntity('box');
    const { picker, camera } = stage(sceneWith([box]));

    expect(picker.pick(CENTRE.x, CENTRE.y, RECT, camera)).toBe(box.entity.id);
  });

  it('still answers nothing on empty space', () => {
    const { picker, camera } = stage(sceneWith([createMeshEntity('box')]));

    expect(picker.pick(0, 0, RECT, camera)).toBeUndefined();
  });

  it('keeps markers out of `surface`, which places dropped models', () => {
    // A marker is an annotation, not a surface: dropping a model onto a light's
    // icon would place it in mid-air for no reason the author could see.
    const { picker, camera } = stage(sceneWith([createLightEntity('point')]));

    expect(picker.surface(CENTRE.x, CENTRE.y, RECT, camera)).toBeNull();
  });
});

/*
 * What a tool's `hit` reads: where the pointer meets the first visible
 * surface, which way it faces, and what a click there would select. A drop
 * reads its point.
 */
describe('the surface under the pointer', () => {
  /** A box at the origin, facing the camera with its +Z face. */
  const box = () => {
    const template = createMeshEntity('box');
    template.entity.transform.position = [0, 0, 0];
    return template;
  };

  it('says where it is, which way it faces and whose it is', () => {
    const cube = box();
    const { picker, camera } = stage(sceneWith([cube]));

    const hit = picker.surface(CENTRE.x, CENTRE.y, RECT, camera);
    expect(hit?.entityId).toBe(cube.entity.id);
    expect(hit?.point.z).toBeGreaterThan(0);
    expect(hit?.normal.toArray().map((value) => Math.round(value))).toEqual([0, 0, 1]);
  });

  it('faces as its mesh is turned, one that a batch draws as one that draws itself', () => {
    const ramp = box();
    ramp.entity.transform.rotation = [Math.PI / 6, 0, 0];
    // Off to the side, and enough of them to draw the ramp in a batch.
    const others = [20, 22, 24, 26].map((x) => {
      const other = box();
      other.entity.transform.position = [x, 0, 0];
      return other;
    });
    const alone = stage(sceneWith([ramp]));
    const batched = stage(sceneWith([ramp, ...others]));
    expect(batched.binder.root.children.some((child) => child instanceof BatchedMesh)).toBe(true);

    for (const { picker, camera } of [alone, batched]) {
      const hit = picker.surface(CENTRE.x, CENTRE.y, RECT, camera);
      expect(hit?.entityId).toBe(ramp.entity.id);
      close(hit?.normal.toArray() ?? [], [0, -0.5, Math.sqrt(3) / 2]);
    }
  });

  it('stays square to a slope that an unequal scale steepens', () => {
    const ramp = box();
    ramp.entity.transform.rotation = [Math.PI / 6, 0, 0];
    const stretched = createEntity('Stretched');
    stretched.entity.transform.scale = [1, 3, 1];
    const { picker, camera } = stage(sceneWith([nest(stretched, ramp), ramp]));

    // Three times as steep, the face leans its normal a third as much.
    const lean = Math.tan(Math.PI / 6) / 3;
    const length = Math.hypot(lean, 1);
    close(picker.surface(CENTRE.x, CENTRE.y, RECT, camera)?.normal.toArray() ?? [], [0, -lean / length, 1 / length]);
  });

  it('names no entity on a surface whose entity refuses to be picked, the point kept', () => {
    const { picker, camera } = stage(sceneWith([box()]), () => false);

    const hit = picker.surface(CENTRE.x, CENTRE.y, RECT, camera);
    expect(hit?.entityId).toBeNull();
    expect(hit?.point.z).toBeGreaterThan(0);
  });

  it('skips a hidden mesh', () => {
    const cube = box();
    const scene = sceneWith([cube]);
    const hidden: SceneDoc = {
      ...scene,
      entities: new Map(scene.entities).set(cube.entity.id, { ...cube.entity, visible: false }),
    };
    const { picker, camera } = stage(hidden);

    expect(picker.surface(CENTRE.x, CENTRE.y, RECT, camera)).toBeNull();
  });
});
