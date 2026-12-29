import { createMeshEntity } from '@three-studio/render3d/core';
import { BatchedMesh } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { close, sceneWith } from '../../../packages/core/test/fixtures';
import { CENTRE, RECT, pickerOn } from '../../../packages/editor/test/overlayRig';
import { windowRegistries } from './windowRegistries';

/* A mesh a batch draws is hidden, and the batch is what a ray meets: the click and the surface are still the mesh's. */
describe('the surface under the pointer, on a batch', () => {
  it('faces as its mesh is turned, one that a batch draws as one that draws itself', () => {
    const box = (x: number) => {
      const template = createMeshEntity('box');
      template.entity.transform.position = [x, 0, 0];
      return template;
    };
    const ramp = box(0);
    ramp.entity.transform.rotation = [Math.PI / 6, 0, 0];
    // Off to the side, and enough of them to draw the ramp in a batch.
    const others = [20, 22, 24, 26].map(box);
    const registries = windowRegistries();
    const alone = pickerOn(registries, sceneWith([ramp]));
    const batched = pickerOn(registries, sceneWith([ramp, ...others]));
    expect(batched.binder.root.children.some((child) => child instanceof BatchedMesh)).toBe(true);

    for (const { picker, camera } of [alone, batched]) {
      const hit = picker.surface(CENTRE.x, CENTRE.y, RECT, camera);
      expect(hit?.entityId).toBe(ramp.entity.id);
      close(hit?.normal.toArray() ?? [], [0, -0.5, Math.sqrt(3) / 2]);
    }
  });
});
