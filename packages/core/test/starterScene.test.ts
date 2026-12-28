import { describe, expect, it } from 'vitest';
import {
  activateCore,
  createCoreRegistries,
  createEntity,
  createStarterScene,
  defineStarter,
  fixedId,
} from '../src/index';

/*
 * A project's first scene is what each core part has it start with: the scene's
 * own code names no type, so that a module gives it something as the kernel does.
 */

describe("a project's first scene", () => {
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
