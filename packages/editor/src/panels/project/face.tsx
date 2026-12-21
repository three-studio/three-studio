import type { AssetEntry } from '@three-studio/core';
import type { ReactElement } from 'react';
import { assetKindContribution, GENERIC_ASSET_ICON } from '../../assets/kindView';
import type { EditorRegistries } from '../../registries';
import type { ConsoleService } from '../../services/console';
import { contained } from '../../services/contained';
import type { EditorServices } from '../../services/services';
import { Contained } from '../../shell/Contained';

/** What an asset's tile shows of it, from its kind's view. */
export interface AssetFace {
  /** Its thumbnail, contained with its icon to fall back on; else its icon. */
  readonly picture: ReactElement;
  /** The line under its name, or `null` for none. */
  readonly detail: string | null;
}

/**
 * An asset's tile, as its kind's view has it. Each part contained, so a
 * module's kind whose code throws costs its own tile's picture or line, said
 * once; a kind with no view shows the generic icon.
 */
export function assetFace(views: EditorRegistries['assetKindViews'], console: ConsoleService, asset: AssetEntry): AssetFace {
  const view = views.get(asset.kind);
  const Icon = view?.icon ?? GENERIC_ASSET_ICON;
  const contribution = assetKindContribution(asset.kind);
  const icon = <Icon size={22} strokeWidth={1.25} className="text-ink-muted" />;
  const Thumbnail = view?.thumbnail;
  return {
    picture:
      Thumbnail === undefined ? (
        icon
      ) : (
        <Contained contribution={contribution} fallback={icon}>
          <Thumbnail asset={asset} />
        </Contained>
      ),
    detail: view?.detail === undefined ? null : contained(console, contribution, () => view.detail?.(asset) ?? null, null),
  };
}

/** A double-click on an asset's tile: its kind's `open`, contained; nothing for a kind without one. */
export function openAsset(views: EditorRegistries['assetKindViews'], services: EditorServices, asset: AssetEntry): void {
  const view = views.get(asset.kind);
  if (view?.open === undefined) return;
  contained(services.console, assetKindContribution(asset.kind), () => view.open?.(asset, services), undefined);
}
