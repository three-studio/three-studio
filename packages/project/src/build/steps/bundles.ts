import { BUILD_LAYOUT, type AssetEntry, type AssetKind } from '@three-studio/core';
import type { ProjectRegistries } from '../../kinds/kindBackend';
import { digestOf, type BuildPlan } from '../buildPlan';
import { bundleKinds } from '../../game/shipping';
import { hashedName } from './assets';

export interface PlannedBundles {
  /** Each kind's file, relative to `build.json`; a kind with nothing to ship is absent. */
  paths: ReadonlyMap<AssetKind, string>;
  /** What is written in them. */
  texts: readonly string[];
  /** How many assets are in them. */
  assetCount: number;
  /** What each kind said of its own. */
  warnings: readonly string[];
}

/**
 * The kinds whose assets ship as one file, each file named by its content.
 *
 * Made before anything is written, with the rest of the plan: a script that does
 * not compile used to be found after `assets/` and `scenes/` had already been
 * replaced, and the folder was left holding half of two builds.
 *
 * By content, as every other file of the game is: a bundle with one fixed name
 * could be served from a visitor's cache beside a newer manifest, registering
 * behaviours the scenes no longer had.
 */
export async function planBundles(
  registries: ProjectRegistries,
  plan: BuildPlan,
  projectPath: string,
  assets: readonly AssetEntry[],
): Promise<PlannedBundles> {
  const paths = new Map<AssetKind, string>();
  const texts: string[] = [];
  const warnings: string[] = [];
  let assetCount = 0;
  for (const bundle of await bundleKinds(registries, projectPath, assets, 'export')) {
    const data = Buffer.from(bundle.text, 'utf8');
    const path = hashedName(bundle.fileName, digestOf(data).sha256);
    plan.addBytes(`${BUILD_LAYOUT.game}/${path}`, data, { kind: 'bundle', assetKind: bundle.kind });
    paths.set(bundle.kind, path);
    texts.push(bundle.text);
    assetCount += bundle.assetCount;
    warnings.push(...(bundle.warnings ?? []));
  }
  return { paths, texts, assetCount, warnings };
}
