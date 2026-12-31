import { createEntity, type SceneDoc } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import { close, nest, sceneWith } from '../../core/test/fixtures';
import { CENTRE, RECT, pickerOn } from './overlayRig';
import { sampledRegistries } from './registries';

const registries = sampledRegistries();

/*
 * A click on a light has to select the light.
 *
 * That is the whole of what this feature is for, and it is the one part no
 * screenshot proves: a marker drawn in the right place and unclickable looks
 * exactly like a marker that works. The beacon stands for whatever draws
 * nothing where it is.
 */

const stage = (scene: SceneDoc, pickable?: (entityId: string) => boolean) => pickerOn(registries, scene, pickable);

describe('picking a marker', () => {
  it('names the beacon a click landed on', () => {
    const beacon = samples.beaconEntity();
    const { picker, camera } = stage(sceneWith([beacon]));

    expect(picker.pick(CENTRE.x, CENTRE.y, RECT, camera)).toBe(beacon.entity.id);
  });

  it('names an eye, which has no geometry either', () => {
    const eye = samples.eyeEntity();
    const { picker, camera } = stage(sceneWith([eye]));

    expect(picker.pick(CENTRE.x, CENTRE.y, RECT, camera)).toBe(eye.entity.id);
  });

  it('lets a click through an entity carrying nothing at all', () => {
    // A bare entity earns no marker, so there is nothing at its origin to catch
    // the click — the wall behind it takes it. See `markerStyleFor`.
    const wall = samples.boxEntity();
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
    const wall = samples.boxEntity();
    wall.entity.transform.position = [0, 0, 5];
    wall.entity.transform.scale = [10, 10, 0.2];
    const beacon = samples.beaconEntity();
    const { picker, camera } = stage(sceneWith([wall, beacon]));

    expect(picker.pick(CENTRE.x, CENTRE.y, RECT, camera)).toBe(beacon.entity.id);
  });

  it('is skipped when the entity refuses to be picked', () => {
    // Locked, in the editor. Skipped rather than refused: the click falls
    // through to whatever is behind, which is what `pickable` means everywhere
    // else in this class.
    const wall = samples.boxEntity();
    wall.entity.transform.position = [0, 0, 5];
    wall.entity.transform.scale = [10, 10, 0.2];
    const beacon = samples.beaconEntity();
    const { picker, camera } = stage(
      sceneWith([wall, beacon]),
      (id) => id !== beacon.entity.id,
    );

    expect(picker.pick(CENTRE.x, CENTRE.y, RECT, camera)).toBe(wall.entity.id);
  });

  it('is skipped once the Gizmos toggle hides the overlay', () => {
    const scene = sceneWith([samples.beaconEntity()]);
    const { picker, overlay, camera } = stage(scene);
    expect(picker.pick(CENTRE.x, CENTRE.y, RECT, camera)).toBeDefined();

    // Three's raycaster does not test `visible`, so hiding the group is only
    // half the answer — `pick` has to ask, and this is what proves it does.
    overlay.update(scene, [], camera, RECT.height, false);
    expect(picker.pick(CENTRE.x, CENTRE.y, RECT, camera)).toBeUndefined();
  });
});

describe('what the overlay did not change', () => {
  it('still picks a box with nothing in front of it', () => {
    const box = samples.boxEntity();
    const { picker, camera } = stage(sceneWith([box]));

    expect(picker.pick(CENTRE.x, CENTRE.y, RECT, camera)).toBe(box.entity.id);
  });

  it('still answers nothing on empty space', () => {
    const { picker, camera } = stage(sceneWith([samples.boxEntity()]));

    expect(picker.pick(0, 0, RECT, camera)).toBeUndefined();
  });

  it('keeps markers out of `surface`, which places dropped models', () => {
    // A marker is an annotation, not a surface: dropping a model onto a light's
    // icon would place it in mid-air for no reason the author could see.
    const { picker, camera } = stage(sceneWith([samples.beaconEntity()]));

    expect(picker.surface(CENTRE.x, CENTRE.y, RECT, camera)).toBeNull();
  });
});

/*
 * What a tool's `hit` reads: where the pointer meets the first visible
 * surface, which way it faces, and what a click there would select. A drop
 * reads its point.
 */
describe('the surface under the pointer', () => {
  it('says where it is, which way it faces and whose it is', () => {
    const cube = samples.boxEntity();
    const { picker, camera } = stage(sceneWith([cube]));

    const hit = picker.surface(CENTRE.x, CENTRE.y, RECT, camera);
    expect(hit?.entityId).toBe(cube.entity.id);
    expect(hit?.point.z).toBeGreaterThan(0);
    expect(hit?.normal.toArray().map((value) => Math.round(value))).toEqual([0, 0, 1]);
  });

  it('faces as its mesh is turned', () => {
    const ramp = samples.boxEntity();
    ramp.entity.transform.rotation = [Math.PI / 6, 0, 0];
    const { picker, camera } = stage(sceneWith([ramp]));

    const hit = picker.surface(CENTRE.x, CENTRE.y, RECT, camera);
    expect(hit?.entityId).toBe(ramp.entity.id);
    close(hit?.normal.toArray() ?? [], [0, -0.5, Math.sqrt(3) / 2]);
  });

  it('stays square to a slope that an unequal scale steepens', () => {
    const ramp = samples.boxEntity();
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
    const { picker, camera } = stage(sceneWith([samples.boxEntity()]), () => false);

    const hit = picker.surface(CENTRE.x, CENTRE.y, RECT, camera);
    expect(hit?.entityId).toBeNull();
    expect(hit?.point.z).toBeGreaterThan(0);
  });

  it('skips a hidden box', () => {
    const cube = samples.boxEntity();
    const scene = sceneWith([cube]);
    const hidden: SceneDoc = {
      ...scene,
      entities: new Map(scene.entities).set(cube.entity.id, { ...cube.entity, visible: false }),
    };
    const { picker, camera } = stage(hidden);

    expect(picker.surface(CENTRE.x, CENTRE.y, RECT, camera)).toBeNull();
  });
});
