import { findComponent, putComponent, type SceneDoc } from '@three-studio/core';
import { createCameraEntity, createLightEntity } from '@three-studio/render3d/core';
import { SceneBinder } from '@three-studio/runtime/SceneBinder';
import { RectAreaLightHelper } from 'three/addons/helpers/RectAreaLightHelper.js';
import {
  CameraHelper,
  DirectionalLightHelper,
  HemisphereLightHelper,
  Quaternion,
  SpotLightHelper,
  Vector3,
  type Object3D,
} from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import type { ViewportOverlay } from '../../../packages/editor/src/viewport/overlay/ViewportOverlay';
import { annotations, mountOverlay } from '../../../packages/editor/test/overlayRig';
import { windowRegistries } from './windowRegistries';

const registries = windowRegistries();

/*
 * What the edit view draws on a light and on a camera, which draw nothing
 * themselves: a marker to click, and on the selected one the shape of what it
 * lights or sees.
 */

const mount = (scene: SceneDoc) => mountOverlay(registries, scene);

const markerIds = (overlay: ViewportOverlay): string[] =>
  overlay.markers.children.map((child) => SceneBinder.resolveEntityId(child) ?? '?');

/**
 * Read off the composed matrix, not off `.scale`.
 *
 * The helpers that size themselves against a light build their world matrix by
 * hand and leave `matrixAutoUpdate` off, so the transform an author sees is in
 * `matrix` and the `scale` property is still whatever it was constructed with.
 */
function scaleOf(object: Object3D | undefined): Vector3 {
  if (!object) throw new Error('no annotation');
  const scale = new Vector3();
  object.matrix.decompose(new Vector3(), new Quaternion(), scale);
  return scale;
}

describe('the marker of what draws nothing', () => {
  it('is given to a light and to a camera', () => {
    const light = createLightEntity('point');
    const camera = createCameraEntity();
    const { overlay } = mount(sceneWith([light, camera]));

    expect(markerIds(overlay).sort()).toEqual([light.entity.id, camera.entity.id].sort());
  });
});

describe('helpers on the selection', () => {
  it('shows a camera its frustum, and only while it is selected', () => {
    const camera = createCameraEntity();
    const scene = sceneWith([camera]);
    const { overlay, frame } = mount(scene);
    expect(annotations(overlay)).toHaveLength(0);

    frame(scene, [camera.entity.id]);
    expect(annotations(overlay)[0]).toBeInstanceOf(CameraHelper);

    frame(scene, []);
    expect(annotations(overlay)).toHaveLength(0);
  });

  it('shows a directional light its plane and its direction', () => {
    const light = createLightEntity('directional');
    const scene = sceneWith([light]);
    const { overlay, frame } = mount(scene);

    frame(scene, [light.entity.id]);
    expect(annotations(overlay)[0]).toBeInstanceOf(DirectionalLightHelper);
  });

  it('shows an ambient light nothing but its marker', () => {
    // The one kind with nothing to draw, and the only one for which that is not
    // a shortfall: it has no position, no direction and no extent, so a shape
    // could only repeat what the marker already says.
    const light = createLightEntity('ambient');
    const scene = sceneWith([light]);
    const { overlay, frame } = mount(scene);

    frame(scene, [light.entity.id]);
    expect(annotations(overlay)).toHaveLength(0);
    expect(overlay.markers.children).toHaveLength(1);
  });

  it('shows a hemisphere light the two colours it blends', () => {
    const light = createLightEntity('hemisphere');
    const scene = sceneWith([light]);
    const { overlay, frame } = mount(scene);

    frame(scene, [light.entity.id]);
    expect(annotations(overlay)[0]).toBeInstanceOf(HemisphereLightHelper);
  });

  it('shows an area light the rectangle it emits from', () => {
    /*
     * The one helper here that is not an annotation of the light so much as the
     * light itself: `width` and `height` have no other visible consequence
     * until something is lit, so the outline is what they are edited against.
     */
    const light = createLightEntity('rectArea');
    const scene = sceneWith([light]);
    const { overlay, frame } = mount(scene);

    frame(scene, [light.entity.id]);
    expect(annotations(overlay)[0]).toBeInstanceOf(RectAreaLightHelper);
  });

  it('shows a projector the same cone as a spot, being one', () => {
    const light = createLightEntity('projector');
    const scene = sceneWith([light]);
    const { overlay, frame } = mount(scene);

    frame(scene, [light.entity.id]);
    expect(annotations(overlay)[0]).toBeInstanceOf(SpotLightHelper);
  });

  it('draws a point light to its range, and keeps it finite when unbounded', () => {
    /*
     * Not `PointLightHelper`, which is a fixed sphere sized by a constructor
     * argument and never again — it says only what the marker says, and says it
     * at the wrong size the moment the range is edited. three's own source has
     * the version that means something, a sphere of the light's range,
     * commented out.
     *
     * `distance: 0` is what `createLight` gives every new point light and means
     * "no falloff limit", so the fallback below is the common case rather than
     * the edge one.
     */
    const light = createLightEntity('point');
    const scene = sceneWith([light]);
    const { overlay, frame } = mount(scene);

    frame(scene, [light.entity.id]);
    const unbounded = annotations(overlay)[0];
    expect(unbounded).toBeDefined();
    expect(scaleOf(unbounded).x).toBeLessThan(50);

    const held = findComponent(scene, light.entity.id, 'light');
    if (!held) throw new Error('no light component');
    putComponent(scene, light.entity.id, { ...held, distance: 12 });

    frame(scene, [light.entity.id]);
    expect(scaleOf(annotations(overlay)[0]).x).toBeCloseTo(12);
  });

  it('rebuilds when the system rebuilds under it', () => {
    /*
     * A light of a different `kind` is a different class, so `LightSystem`
     * answers `'remount'` and hands back a new object. Nothing tells the overlay;
     * it notices because the object it annotated is no longer the one mounted.
     * Left uncaught, the cone would keep tracking a light nothing draws.
     */
    const light = createLightEntity('spot');
    const scene = sceneWith([light]);
    const { overlay, frame } = mount(scene);
    frame(scene, [light.entity.id]);
    expect(annotations(overlay)[0]).toBeInstanceOf(SpotLightHelper);

    const held = findComponent(scene, light.entity.id, 'light');
    if (!held) throw new Error('no light component');
    putComponent(scene, light.entity.id, { ...held, kind: 'directional' });

    frame(scene, [light.entity.id]);
    expect(annotations(overlay)).toHaveLength(1);
    expect(annotations(overlay)[0]).toBeInstanceOf(DirectionalLightHelper);
  });

  it('keeps a spot cone finite when its range is unbounded', () => {
    /*
     * `distance: 0` means "no falloff limit" and is what `createLight` gives
     * every new spot — so this is the common case, not the edge one.
     * `SpotLightHelper.update` answers it with a cone of a thousand units, which
     * is not so much wrong as unusable: the cone exists to show the angle, and
     * an angle is read near the apex.
     */
    const light = createLightEntity('spot');
    const scene = sceneWith([light]);
    const { overlay, frame } = mount(scene);

    frame(scene, [light.entity.id]);
    const helper = annotations(overlay)[0];
    if (!(helper instanceof SpotLightHelper)) throw new Error('no cone');
    expect(helper.cone.scale.z).toBeLessThan(50);
  });

  it('draws a bounded spot to its actual range', () => {
    const light = createLightEntity('spot');
    const scene = sceneWith([light]);
    const { overlay, frame } = mount(scene);

    const held = findComponent(scene, light.entity.id, 'light');
    if (!held) throw new Error('no light component');
    putComponent(scene, light.entity.id, { ...held, distance: 20 });

    frame(scene, [light.entity.id]);
    const helper = annotations(overlay)[0];
    if (!(helper instanceof SpotLightHelper)) throw new Error('no cone');
    expect(helper.cone.scale.z).toBe(20);
  });
});
