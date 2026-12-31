import { componentsOf, createEntity, createNewScene, createStarterScene, prefabToScene, type SceneDoc } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { prefabWith } from '../../../packages/core/test/fixtures';
import { gameRegistries } from './registries';

/* What surrounds a scene no one has touched: a grey, in an entity that shows where to change it. */

const registries = gameRegistries();

/** The roots of a scene, each with the types it holds. */
const rootsOf = (scene: SceneDoc) =>
  scene.rootOrder.map((id) => [scene.entities.get(id)?.name, componentsOf(registries, scene, id).map(({ type }) => type)]);

describe('an Environment entity', () => {
  it('comes last in a project’s first scene, after what it is lit by and seen through', () => {
    expect(rootsOf(createStarterScene(registries)).at(-1)).toEqual(['Environment', ['sky']]);
  });

  it('is all there is of a new scene, and another entity each time', () => {
    const scenes = [createNewScene(registries, 'Level 2'), createNewScene(registries, 'Level 3')];
    expect(scenes.map(rootsOf)).toEqual([[['Environment', ['sky']]], [['Environment', ['sky']]]]);
    expect(new Set(scenes.flatMap(({ rootOrder }) => rootOrder)).size).toBe(2);
    expect(scenes.flatMap((scene) => scene.rootOrder.flatMap((id) => componentsOf(registries, scene, id)))).toMatchObject([
      { source: { kind: 'color', color: '#2b2f33' } },
      { source: { kind: 'color', color: '#2b2f33' } },
    ]);
  });

  it('is not in a prefab that is open: it would be saved with it', () => {
    const crate = createEntity('Crate');
    expect(rootsOf(prefabToScene(prefabWith('Crate', [crate], crate.entity.id)))).toEqual([['Crate', []]]);
  });
});
