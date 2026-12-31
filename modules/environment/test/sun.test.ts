import { createSceneId, noOverrides, type EntityTemplate, type SceneDoc } from '@three-studio/core';
import { sunOf } from '@three-studio/render3d/runtime';
import { AssetCache, NULL_ASSET_RESOLVER, StudioTime, World, type LoadedScene } from '@three-studio/runtime';
import { Color, Vector3 } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import { standInForTheBrowser, takeTheBrowserBack } from '../../../packages/runtime/test/worldRig';
import { gameRegistries } from './registries';
import { skySource, surrounding } from './scenes';

/* The sun that a sky gives what shades itself, as water does: that of the one that is drawn, wherever what reads it is. */

const registries = gameRegistries();

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

/** A sky whose sun is at this height, and around in no other way. */
const sunAt = (name: string, elevation: number): EntityTemplate =>
  surrounding(name, { sky: { ...skySource('procedural'), elevation, azimuth: 0 } });

/** What a frame reads of it: how high it is, in degrees, and `null` where there is none. */
function sunIn(world: World): number | null {
  world.prepareDraw();
  const [direction, color] = [new Vector3(), new Color('#000000')];
  if (!sunOf(world.binder.context).read(null, direction, color)) return null;
  // As its disc is.
  expect(color).toEqual(new Color('#ffffff'));
  return Math.round((Math.asin(direction.y) * 180) / Math.PI);
}

const degrees = (value: number): number => (value * Math.PI) / 180;

describe('the sun of the sky', () => {
  it('is that of the one drawn: the active scene’s, another’s where it has none, and none where there is no sky', async () => {
    const world = await World.play({
      time: new StudioTime(),
      registries,
      assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
      settings: noOverrides(),
    });
    onTestFinished(() => world.dispose());
    const started = async (name: string, templates: readonly EntityTemplate[], active: boolean): Promise<LoadedScene> => {
      const document: SceneDoc = { ...sceneWith(templates), id: createSceneId(), name };
      const scene = world.loadScene(document);
      await scene.ready;
      if (active) world.setActiveScene(scene);
      world.startScene(scene);
      return scene;
    };
    const hall = await started('Hall', [], true);
    expect(sunIn(world)).toBeNull();

    const noon = await started('Noon', [sunAt('Noon', degrees(80))], false);
    expect(sunIn(world)).toBe(80);
    const dusk = await started('Dusk', [sunAt('Dusk', degrees(5))], true);
    expect(sunIn(world)).toBe(5);

    world.setActiveScene(hall);
    expect(sunIn(world)).toBe(80);
    world.unloadScene(noon);
    expect(sunIn(world)).toBe(5);
    world.unloadScene(dusk);
    expect(sunIn(world)).toBeNull();
  });

  it('follows the sky as it is edited, hidden, and made one that has none', () => {
    const [noon, dusk] = [sunAt('Noon', degrees(80)), sunAt('Dusk', degrees(5))];
    const world = World.edit({
      time: new StudioTime(),
      registries,
      assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
      settings: noOverrides(),
      document: sceneWith([noon, dusk]),
    });
    onTestFinished(() => world.dispose());
    const shown = (...templates: readonly EntityTemplate[]) => {
      world.binder.sync(sceneWith(templates));
      return sunIn(world);
    };
    const { entity } = noon;
    expect(sunIn(world)).toBe(80);
    expect(shown({ ...noon, components: sunAt('Noon', degrees(30)).components }, dusk)).toBe(30);
    expect(shown({ ...noon, entity: { ...entity, visible: false } }, dusk)).toBe(5);
    expect(shown({ entity, components: surrounding('Noon', { sky: skySource('color') }).components }, dusk)).toBeNull();
    expect(shown({ entity, components: surrounding('Noon', { sky: skySource('image') }).components }, dusk)).toBeNull();
    expect(shown(dusk)).toBe(5);
  });
});
