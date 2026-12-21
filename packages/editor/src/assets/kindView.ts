import type { AssetEntry, AssetKind } from '@three-studio/core';
import type { Icon } from '@three-studio/ui';
import { File } from 'lucide-react';
import type { ComponentType } from 'react';
import type { PreviewSurface } from '../import/preview/PreviewSurface';
import type { EditorServices } from '../services/services';

/**
 * How the editor shows an asset of one kind: what its tile, its list row, its
 * import row and its preview look like, and what a double-click does.
 *
 * Registered by the editor part of whoever defines the kind (`assetKindViews`),
 * so the Project panel and the import dialog read it by the asset's kind and
 * name none: they used to hold a table of icons each, a table of labels, and a
 * branch per kind for a clip's waveform, a prefab's double-click and a model's
 * preview — every one of them a place a module's kind could not reach. A kind
 * with no view shows the kernel's generic icon and nothing else.
 *
 * Its code is a contribution's: a thumbnail renders contained, and every
 * function here is called through `contained`, so a throw costs that tile or
 * that preview and is said once in the Console.
 */
export interface AssetKindView {
  readonly id: AssetKind;
  readonly icon: Icon;
  /** In place of its icon on a tile: a texture's image, a clip's waveform and its Audition. */
  readonly thumbnail?: ComponentType<{ readonly asset: AssetEntry }>;
  /** The tile's second line: a clip's length, channels and rate; `null` for none. */
  detail?(asset: AssetEntry): string | null;
  /** A double-click on its tile: a prefab's Prefab Mode. */
  open?(asset: AssetEntry, services: EditorServices): void;
  /**
   * How a file of the kind is shown before it is imported. Loaded on first use,
   * so a dialog full of PNGs never pays for the model preview's renderer and
   * loaders.
   */
  preview?(): Promise<PreviewSurface>;
}

/** The icon of a kind no view describes: a missing module's, or one whose part registers no view. */
export const GENERIC_ASSET_ICON: Icon = File;

/** What a fault in a kind's view is said as. */
export function assetKindContribution(kind: AssetKind): { readonly kind: string; readonly id: string } {
  return { kind: 'asset kind', id: kind };
}
