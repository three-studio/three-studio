import {
  collectSceneAssets,
  createEntity,
  findAssetUsage,
  findBrokenReferences,
  fixedId,
  isUsed,
  totalUses,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import { gameRegistries } from './registries';
import { lightSource, skySource, surrounding } from './scenes';

/*
 * The images that surround a scene are its components', as a model is: every
 * walk that follows what a scene holds finds them there. The scene's own once,
 * which each walk had to ask apart, they were forgotten by the export: a build
 * came up with no sky and every surface unlit.
 */

const registries = gameRegistries();

const SKY = fixedId('asset', 'tex-sky');
const IBL = fixedId('asset', 'tex-ibl');

const seen = { ...skySource('image'), assetId: SKY };
const lit = (assetId: typeof SKY) => ({ source: { ...lightSource('image'), assetId } });

describe('the images that surround a scene', () => {
  it('are used by the entity that holds them, once for the two that name one', () => {
    const outside = surrounding('Outside', { sky: seen, light: lit(SKY) });
    const usage = findAssetUsage(registries, SKY, sceneWith([createEntity('Ground'), outside]), new Map());

    expect(isUsed(usage)).toBe(true);
    expect(totalUses(usage)).toBe(1);
    expect(usage.entities).toEqual([outside.entity.id]);
  });

  it('ship with it, the sky’s and the light’s', () => {
    const scene = sceneWith([surrounding('Outside', { sky: seen, light: lit(IBL) })]);
    expect([...collectSceneAssets(registries, scene, new Map())].sort()).toEqual([IBL, SKY]);
  });

  it('are said missing where they are named', () => {
    const outside = surrounding('Outside', { sky: seen });
    expect(findBrokenReferences(registries, sceneWith([outside]), new Set())).toEqual([{ entityId: outside.entity.id, assetId: SKY }]);
  });
});
