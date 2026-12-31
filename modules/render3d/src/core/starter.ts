import { createEntity, defineStarter, fixedId } from '@three-studio/core';
import { createCameraEntity } from './camera/defaults';
import { createGeometry } from './geometry';
import { createLightEntity } from './light/defaults';
import { createMaterial } from './material';
import { createMeshComponent } from './mesh/defaults';

/** What there is to see a first game by: a ground, a sun, a sky and the camera the game is seen through. */
export const starter = defineStarter({
  id: fixedId('starter', 'render3d'),
  order: 10,
  scenes: 'first',
  entities() {
    // A slab rather than a rotated plane. A plane would look the same, but its
    // entity carries a -90° rotation, and a rotated static body makes the
    // character controller lose part of a sideways move — measurably, and only
    // sideways. An unrotated box has none of that, and matches what other engines
    // ship as a default floor.
    const ground = createEntity('Ground', [
      {
        ...createMeshComponent('box'),
        geometry: { ...createGeometry('box'), width: 40, height: 1, depth: 40 },
        material: createMaterial('#6f7378'),
        // The ground receives shadows but has nothing above it to cast onto.
        castShadow: false,
      },
    ]);
    ground.entity.transform.position = [0, -0.5, 0];

    const camera = createCameraEntity();
    for (const component of camera.components) {
      if (component.type === 'camera') component.main = true;
    }
    return [ground, createLightEntity('directional'), createLightEntity('hemisphere'), camera];
  },
});
