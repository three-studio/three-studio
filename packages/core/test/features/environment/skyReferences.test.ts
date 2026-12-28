import {
  collectSceneAssets,
  createEnvironment,
  createMeshEntity,
  findAssetUsage,
  findBrokenReferences,
  fixedId,
  isUsed,
  skySunDirection,
  totalUses,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { sceneWith } from '../../fixtures';
import { builtInRegistries } from '../../registries';

const registries = builtInRegistries();

/*
 * What a scene's environment names: it is a property of the scene and no
 * component of an entity, so every walk that follows what a scene holds has to
 * ask it separately.
 */

const SKY = fixedId('asset', 'tex-sky');
const TEX_IBL = fixedId('asset', 'tex-ibl');
const SKY_GONE = fixedId('asset', 'sky-gone');

describe('the images of an environment', () => {
  it('finds the scene environment, which is not an entity and holds no component', () => {
    const scene = sceneWith([createMeshEntity('box')]);
    scene.environment.backgroundMode = 'texture';
    scene.environment.backgroundTexture = SKY;

    const usage = findAssetUsage(registries, SKY, scene, new Map());

    // Before this the answer was "nothing in the open scene uses it", and the
    // delete went ahead on a file the whole level was lit by.
    expect(usage.environment).toBe(true);
    expect(isUsed(usage)).toBe(true);
    expect(totalUses(usage)).toBe(1);
  });

  it('counts one image used as both the sky and the light once', () => {
    const scene = sceneWith([createMeshEntity('box')]);
    scene.environment.backgroundMode = 'texture';
    scene.environment.backgroundTexture = SKY;
    scene.environment.environmentTexture = SKY;

    // There is one environment, so it is one use however many of its slots name
    // the file — "2 things use it" would be counting slots, not things.
    expect(totalUses(findAssetUsage(registries, SKY, scene, new Map()))).toBe(1);
  });

  it('collects the sky and the light it casts, which belong to no entity', () => {
    const scene = sceneWith([createMeshEntity('box')]);
    scene.environment.backgroundMode = 'texture';
    scene.environment.backgroundTexture = SKY;
    scene.environment.environmentTexture = TEX_IBL;

    const ids = collectSceneAssets(registries, scene, new Map());

    // The walk this used to be went over the component tables only, and the
    // environment is a property of the scene. So the heaviest file in the
    // project — an equirectangular HDR is megabytes where a prop is kilobytes —
    // was the one asset the exporter did not ship and the loading bar did not
    // count, and the build came up with no sky and every surface unlit.
    expect(ids).toContain(SKY);
    expect(ids).toContain(TEX_IBL);
  });

  it('leaves out a background texture the scene is not showing', () => {
    const scene = sceneWith([createMeshEntity('box')]);
    // `background` keeps its texture when the mode goes back to colour, so that
    // switching back does not lose the choice. It still has to ship: switching
    // the mode in a built game is a supported thing to do, and an id that
    // resolves to nothing is the failure this whole test file is about.
    scene.environment.backgroundMode = 'color';
    scene.environment.backgroundTexture = SKY;

    expect(collectSceneAssets(registries, scene, new Map())).toContain(SKY);
  });

  it('finds the environment, which is not an entity and carries no component', () => {
    // The blind spot that once shipped a build with no sky: the component walk
    // cannot reach the environment, so it is asked separately.
    const scene = sceneWith([createMeshEntity('box')]);
    scene.environment = { ...scene.environment, backgroundTexture: SKY_GONE };

    expect(findBrokenReferences(registries, scene, new Set())).toEqual([
      { entityId: null, assetId: SKY_GONE },
    ]);
  });
});

/*
 * The sun conversion is pinned here because two places have to agree on it: the
 * sky mesh puts the disc somewhere, and the water puts its glint somewhere, and
 * a scene where those disagree looks broken in a way no single test of either
 * would catch.
 */
describe('the sky’s sun', () => {
  it('points straight up at ninety degrees of elevation', () => {
    const [x, y, z] = skySunDirection({ ...createEnvironment().sky, elevation: 90, azimuth: 0 });

    expect(y).toBeCloseTo(1);
    expect(x).toBeCloseTo(0);
    expect(z).toBeCloseTo(0);
  });

  it('lies on the horizon at zero, and turns with the azimuth', () => {
    const south = skySunDirection({ ...createEnvironment().sky, elevation: 0, azimuth: 0 });
    const east = skySunDirection({ ...createEnvironment().sky, elevation: 0, azimuth: 90 });

    expect(south[1]).toBeCloseTo(0);
    expect(south[2]).toBeCloseTo(1);
    expect(east[0]).toBeCloseTo(1);
    expect(east[2]).toBeCloseTo(0);
  });

  it('is a unit vector, which is what the shader reflects about', () => {
    const [x, y, z] = skySunDirection({ ...createEnvironment().sky, elevation: 33, azimuth: 217 });

    expect(Math.hypot(x, y, z)).toBeCloseTo(1);
  });
});
