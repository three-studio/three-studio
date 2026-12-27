import { describe, expect, it } from 'vitest';
import {
  activateCore,
  componentsOf,
  createCoreRegistries,
  createEntity,
  createStarterScene,
  defineStarter,
  fixedId,
} from '../src/index';
import { builtInRegistries } from './registries';

/*
 * A project's first scene is what each core part has it start with: the scene's
 * own code names no type, so that a module gives it something as the kernel does.
 */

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

  it('holds what each part gives, by the order each declares, made afresh every time', () => {
    const registries = createCoreRegistries();
    const giving = (id: 'lake' | 'boat', order: number, ...names: readonly string[]) =>
      defineStarter({
        id: fixedId('starter', id),
        order,
        entities: () => names.map((name) => createEntity(name)),
      });
    // Registered after the kernel, as a module is, and told to come before it.
    activateCore(registries);
    registries.starters.register(giving('boat', 30, 'Boat', 'Oar'));
    registries.starters.register(giving('lake', 5, 'Lake'));

    const first = createStarterScene(registries);
    const names = first.rootOrder.map((id) => first.entities.get(id)?.name);
    expect(names).toEqual(['Lake', 'Ground', 'Directional Light', 'Hemisphere Light', 'Camera', 'Boat', 'Oar']);

    const second = createStarterScene(registries);
    expect(second.rootOrder.filter((id) => first.entities.has(id))).toEqual([]);
  });
});
