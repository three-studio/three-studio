import { describe, expect, it } from 'vitest';
import {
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
    const giving = (id: 'ground' | 'lake' | 'boat', order: number, ...names: readonly string[]) =>
      defineStarter({
        id: fixedId('starter', id),
        order,
        entities: () => names.map((name) => createEntity(name)),
      });
    // The lake is registered last, as a module's is after the kernel's, and told to come first.
    registries.starters.register(giving('ground', 10, 'Ground', 'Sun'));
    registries.starters.register(giving('boat', 30, 'Boat', 'Oar'));
    registries.starters.register(giving('lake', 5, 'Lake'));

    const first = createStarterScene(registries);
    const names = first.rootOrder.map((id) => first.entities.get(id)?.name);
    expect(names).toEqual(['Lake', 'Ground', 'Sun', 'Boat', 'Oar']);

    const second = createStarterScene(registries);
    expect(second.rootOrder.filter((id) => first.entities.has(id))).toEqual([]);
  });
});
