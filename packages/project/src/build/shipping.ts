import type { AssetEntry, AssetKind } from '@three-studio/core';
import { isDocument } from '../assets/assetLibraries';
import type { KindBundle, ProjectRegistries } from '../kinds/kindBackend';
import { inPathOrder } from '../paths';

/*
 * How an asset reaches a game, decided once for an export and a launch: they
 * choose which assets ship, and never how one does.
 */

/**
 * The way an asset ships, and it ships one way only: in its kind's one file, as
 * a document of `build.json`, or as a file of its own.
 *
 * A material and a prefab used to ship twice, in the manifest and as a file that
 * nothing ever read.
 */
export function shippingOf(registries: ProjectRegistries, asset: AssetEntry): 'bundle' | 'document' | 'file' {
  if (registries.assetKindBackends.get(asset.kind)?.bundle !== undefined) return 'bundle';
  return isDocument(registries, asset) ? 'document' : 'file';
}

/** A kind's one file, and how many assets are in it. */
export interface BundledKind extends KindBundle {
  readonly kind: AssetKind;
  readonly assetCount: number;
}

/** The one file of each kind that ships as one, made of every asset of that kind among `assets`. */
export async function bundleKinds(
  registries: ProjectRegistries,
  projectPath: string,
  assets: readonly AssetEntry[],
  purpose: 'play' | 'export',
): Promise<readonly BundledKind[]> {
  const bundled: BundledKind[] = [];
  for (const part of registries.assetKindBackends.values()) {
    const ofKind = assets.filter(({ kind }) => kind === part.id).sort(inPathOrder);
    const bundle = (await part.bundle?.(projectPath, ofKind, purpose)) ?? null;
    if (bundle !== null) bundled.push({ ...bundle, kind: part.id, assetCount: ofKind.length });
  }
  return bundled;
}
