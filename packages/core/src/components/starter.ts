import { fixedId } from '../ids';
import { createEntity } from '../scene/entity';
import { createGeometry } from '../scene/geometry';
import { createMaterial } from '../scene/material';
import { defineStarter } from '../scene/starter';
import { createCameraEntity } from './camera/defaults';
import { createLightEntity } from './light/defaults';
import { createMeshComponent } from './mesh/defaults';

/*
 * The imports point at each `<type>/defaults.ts` and never at its `index.ts`:
 * an index is the type's definition, and the core's activation list is the one
 * place that imports it.
 */

/** What there is to see a first game by: a ground, a sun, a sky and the camera the game is seen through. */
export const basicsStarter = defineStarter({
  id: fixedId('starter', 'basics'),
  order: 10,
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
      if (component.type === 'camera') component.isMain = true;
    }
    return [ground, createLightEntity('directional'), createLightEntity('hemisphere'), camera];
  },
});
