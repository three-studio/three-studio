import { audioSourceType, type AudioSourceComponent } from '@three-studio/audio/core';
import { assertDefined, createEntity, findComponent, fixedId, type EntityTemplate, type SceneDoc } from '@three-studio/core';
import { LineSegments, Mesh, type Object3D } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import { annotations, mountOverlay } from '../../../packages/editor/test/overlayRig';
import { windowRegistries } from './windowRegistries';

const registries = windowRegistries();

const mount = (scene: SceneDoc) => mountOverlay(registries, scene);

/** An entity made of a source with a clip, and these fields over a new one's. */
const source = (fields: Partial<AudioSourceComponent> = {}): EntityTemplate =>
  createEntity('Speaker', [{ ...audioSourceType.create(), assetId: fixedId('asset', 'clip'), ...fields }]);

/** The uniform scale of each sphere the gizmo drew, near first. */
function spheresOf(root: Object3D | undefined): number[] {
  return (root?.children ?? [])
    .filter((child): child is Mesh => child instanceof Mesh)
    .map((mesh) => mesh.scale.x);
}

/** Whether each cone outline is being drawn, inner first. */
function conesOf(root: Object3D | undefined): boolean[] {
  return (root?.children ?? [])
    .filter((child): child is LineSegments => child instanceof LineSegments)
    .map((lines) => lines.visible);
}

describe('what a positional sound covers', () => {
  it('draws nothing for a flat sound, whose marker already says everything', () => {
    // The same answer an ambient light gets, and for the same reason: a 2D
    // source has neither a distance nor a direction to show.
    const speaker = source({ spatialBlend: 0 });
    const scene = sceneWith([speaker]);
    const { overlay, frame } = mount(scene);

    frame(scene, [speaker.entity.id]);
    expect(annotations(overlay)).toHaveLength(0);
  });

  it('anchors on the entity container, since the component builds no object', () => {
    // The whole reason `SceneBinder.containerFor` exists. Before it,
    // `objectsFor` answered empty for an audio source and the gizmo could never
    // mount at all.
    const speaker = source();
    const scene = sceneWith([speaker]);
    const { overlay, frame } = mount(scene);

    frame(scene, [speaker.entity.id]);
    expect(annotations(overlay)).toHaveLength(1);
  });

  it('goes away when the source is dialled back to 2D while it is selected', () => {
    // `mount` already refuses a flat source, but that only settles the sound
    // that was *already* flat when it was selected. Dragging 2D ↔ 3D down to
    // zero changes nothing the helper table keys on — the anchor is the entity
    // container, whose identity never moves — so the gizmo is only ever asked to
    // update, and it has to answer this itself.
    const speaker = source();
    const scene = sceneWith([speaker]);
    const { overlay, frame } = mount(scene);

    frame(scene, [speaker.entity.id]);
    expect(annotations(overlay)[0]?.visible).toBe(true);

    assertDefined(findComponent(scene, speaker.entity.id, 'audioSource'), 'the source').spatialBlend = 0;
    frame(scene, [speaker.entity.id]);
    expect(annotations(overlay)[0]?.visible).toBe(false);
  });

  it('sizes the two spheres from the document, not from an audio graph', () => {
    const speaker = source({ refDistance: 3, maxDistance: 25 });
    const scene = sceneWith([speaker]);
    const { overlay, frame } = mount(scene);

    frame(scene, [speaker.entity.id]);
    const radii = spheresOf(annotations(overlay)[0]);
    expect(radii).toEqual([3, 25]);
  });

  it('ignores the entity`s scale, because Web Audio distances are world units', () => {
    // An entity scaled by ten does not make its sound carry ten times further.
    // A gizmo that grew with the scale would be a confident lie.
    const speaker = source({ refDistance: 2, maxDistance: 10 });
    speaker.entity.transform.scale = [10, 10, 10];
    const scene = sceneWith([speaker]);
    const { overlay, frame } = mount(scene);

    frame(scene, [speaker.entity.id]);
    expect(spheresOf(annotations(overlay)[0])).toEqual([2, 10]);
  });

  it('draws a cone only once the source has stopped being omnidirectional', () => {
    const speaker = source();
    const scene = sceneWith([speaker]);
    const { overlay, frame } = mount(scene);

    frame(scene, [speaker.entity.id]);
    expect(conesOf(annotations(overlay)[0])).toEqual([false, false]);

    const held = assertDefined(findComponent(scene, speaker.entity.id, 'audioSource'), 'the source');
    held.coneInnerAngle = 40;
    held.coneOuterAngle = 90;
    frame(scene, [speaker.entity.id]);
    expect(conesOf(annotations(overlay)[0])).toEqual([true, true]);
  });

  it('opens the cone down −Z, the direction the runtime reads off the same matrix', () => {
    // A screenshot cannot settle this — a cone drawn down +Z looks much the same
    // from a perspective camera — and getting it wrong would put every
    // directional sound's audible lobe behind the object it belongs to.
    const speaker = source({ refDistance: 2, maxDistance: 6, coneInnerAngle: 90 });
    const scene = sceneWith([speaker]);
    const { overlay, frame } = mount(scene);

    frame(scene, [speaker.entity.id]);
    const cone = (annotations(overlay)[0]?.children ?? []).find(
      (child): child is LineSegments => child instanceof LineSegments && child.visible,
    );
    const points = cone?.geometry.getAttribute('position');
    expect(points).toBeDefined();

    // The mouth sits a whole reach away, on the negative side.
    const reach = Math.min(2 * 3, 6);
    expect(points?.getZ(0)).toBeCloseTo(-reach, 5);
    // …and at a 90° cone the mouth's radius equals its reach.
    expect(Math.hypot(points?.getX(0) ?? 0, points?.getY(0) ?? 0)).toBeCloseTo(reach, 5);
  });
});
