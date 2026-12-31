import { assetUrl, hasImagePreview, type AssetEntry } from '@three-studio/core';
import { Boxes, Image } from 'lucide-react';
import { dropParent, dropPosition } from '../commands/placeEntity';
import { instantiatePrefab } from '../commands/prefabCommands';
import type { AssetKindView } from './kindView';

/**
 * A texture an `<img>` decodes, drawn through the asset protocol. Not every
 * texture: an `.hdr` is one an `<img>` cannot open, and it drew a broken tile —
 * hence `hasImagePreview` rather than the kind. Without it, the icon.
 */
function TextureThumbnail({ asset }: { asset: AssetEntry }) {
  if (!hasImagePreview(asset)) return <Image size={22} strokeWidth={1.25} className="text-ink-muted" />;
  return (
    <img src={assetUrl(asset.path, asset.hash)} alt="" className="min-h-0 flex-1 object-contain" style={{ imageRendering: 'auto' }} />
  );
}

/** The kernel's kinds as the editor shows them. A preview is imported when first asked for, a chunk of its own in the build. */
export const KERNEL_ASSET_KIND_VIEWS: readonly AssetKindView[] = [
  {
    id: 'texture',
    icon: Image,
    thumbnail: TextureThumbnail,
    preview: async () => new (await import('../import/preview/ImagePreview')).ImagePreview(),
  },
  {
    id: 'prefab',
    icon: Boxes,
    // As Unity does on a double-click; an image has no second action worth guessing at.
    open: (asset, services) => services.documents.openPrefab(asset.id),
    place: (asset, at, ctx) => instantiatePrefab(ctx.services, asset.id, dropPosition(at), dropParent(at)),
  },
];
