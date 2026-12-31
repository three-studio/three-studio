import { describe, expect, it } from 'vitest';
import { fixedId } from '../src/ids';
import { createCoreRegistries } from '../src/registries';
import { createNewScene, createStarterScene } from '../src/scene/defaults';
import { createEntity } from '../src/scene/entity';
import type { SceneDoc } from '../src/scene/schema';
import { defineStarter } from '../src/scene/starter';

/*
 * A new scene is what each core part has it start with: the scene's own code
 * names no type, so that a module gives it something as the kernel would.
 */

const registries = createCoreRegistries();
const giving = (id: 'ground' | 'lake' | 'boat', order: number, scenes: 'every' | 'first', ...names: readonly string[]) =>
  registries.starters.register(
    defineStarter({ id: fixedId('starter', id), order, scenes, entities: () => names.map((name) => createEntity(name)) }),
  );
// The lake is registered last, as a module's is after those it runs on, and told to come first.
giving('ground', 10, 'first', 'Ground', 'Sun');
giving('boat', 30, 'every', 'Boat', 'Oar');
giving('lake', 5, 'every', 'Lake');

const namesIn = (scene: SceneDoc) => scene.rootOrder.map((id) => scene.entities.get(id)?.name);

describe("a project's first scene", () => {
  it('holds what each part gives, by the order each declares, made afresh every time', () => {
    const first = createStarterScene(registries);
    expect(namesIn(first)).toEqual(['Lake', 'Ground', 'Sun', 'Boat', 'Oar']);

    const second = createStarterScene(registries);
    expect(second.rootOrder.filter((id) => first.entities.has(id))).toEqual([]);
  });
});

describe('any other new scene', () => {
  it('holds what each part gives every scene, under its own name', () => {
    const scene = createNewScene(registries, 'Level 2');
    expect(scene.name).toBe('Level 2');
    expect(namesIn(scene)).toEqual(['Lake', 'Boat', 'Oar']);
  });
});
