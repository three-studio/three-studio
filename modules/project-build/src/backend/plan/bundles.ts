import { BUILD_LAYOUT, type AssetKind } from '@three-studio/core';
import type { GameBundle } from '@three-studio/project';
import { digestOf, type BuildPlan } from './buildPlan';
import { hashedName } from './assets';

/**
 * The one file of each kind that ships as one, where it is, relative to
 * `build.json`.
 *
 * Named by its content, as every other file of the game is: a bundle with one
 * fixed name could be served from a visitor's cache beside a newer manifest,
 * registering behaviours the scenes no longer had.
 */
export function planBundles(plan: BuildPlan, bundles: readonly GameBundle[]): ReadonlyMap<AssetKind, string> {
  return new Map(
    bundles.map(({ kind, fileName, text }) => {
      const data = Buffer.from(text, 'utf8');
      const path = hashedName(fileName, digestOf(data).sha256);
      plan.addBytes(`${BUILD_LAYOUT.game}/${path}`, data, { kind: 'bundle', assetKind: kind });
      return [kind, path];
    }),
  );
}
