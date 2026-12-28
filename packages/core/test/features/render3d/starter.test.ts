import { componentsOf, createStarterScene } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { builtInRegistries } from '../../registries';

describe("a project's first scene", () => {
  it('holds a ground, a sun, a sky and the camera the game is seen through', () => {
    const registries = builtInRegistries();
    const scene = createStarterScene(registries);

    const roots = scene.rootOrder.map((id) => ({
      ...scene.entities.get(id),
      components: componentsOf(registries, scene, id),
    }));
    expect(roots).toMatchObject([
      {
        name: 'Ground',
        // A slab, its top at the height of the grid: a plane turned flat makes a character lose part of a sideways move.
        transform: { position: [0, -0.5, 0], rotation: [0, 0, 0] },
        components: [
          {
            type: 'mesh',
            geometry: { kind: 'box', width: 40, height: 1, depth: 40 },
            material: { color: '#6f7378' },
            castShadow: false,
            receiveShadow: true,
          },
        ],
      },
      { name: 'Directional Light', components: [{ type: 'light', kind: 'directional' }] },
      { name: 'Hemisphere Light', components: [{ type: 'light', kind: 'hemisphere' }] },
      { name: 'Camera', components: [{ type: 'camera', isMain: true }] },
    ]);
    expect(scene.entities.size).toBe(4);
  });
});
