import {
  assetUrl,
  createComponentForEntity,
  createModelEntity,
  hasImagePreview,
  type AssetEntry,
} from '@three-studio/core';
import { Atom, Box, Boxes, FileCode, Image, Palette, Sparkles } from 'lucide-react';
import { dropParent, dropPosition, placeTemplate } from '../commands/placeEntity';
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

/**
 * The kernel's kinds as the editor shows them. The previews are imported
 * when first asked for: the model's pulls in the loaders, which a dialog of
 * PNGs should not pay for, and is a chunk of its own in the build.
 */
export const KERNEL_ASSET_KIND_VIEWS: readonly AssetKindView[] = [
  {
    id: 'texture',
    icon: Image,
    thumbnail: TextureThumbnail,
    preview: async () => new (await import('../import/preview/ImagePreview')).ImagePreview(),
  },
  {
    id: 'model',
    icon: Box,
    preview: async () => new (await import('../import/preview/ModelPreview')).ModelPreview(),
    place: (asset, at, ctx) => {
      const template = createModelEntity(asset.id, asset.name);
      // What *Generate colliders* asks for: the Collider Add Component gives a
      // model, a mesh built from its triangles, in the same undo step. A model
      // is one entity until it is unpacked, every node of it its own, so one
      // collider covers it all; Unpack hands each piece a copy. The model's view
      // names the collider: render3d's and physics' coupling, until both are
      // modules of their own.
      if (asset.settings.kind === 'model' && asset.settings.generateColliders) {
        template.components.push(createComponentForEntity(ctx.registries, 'collider', template.components));
      }
      placeTemplate(ctx.services.documents, template, at);
    },
  },
  {
    id: 'prefab',
    icon: Boxes,
    // Unity opens a prefab on double-click; the other kernel kinds have no
    // second action worth guessing at.
    open: (asset, services) => services.documents.openPrefab(asset.id),
    place: (asset, at, ctx) => instantiatePrefab(ctx.services, asset.id, dropPosition(at), dropParent(at)),
  },
  { id: 'material', icon: Palette },
  { id: 'physicsMaterial', icon: Atom },
  { id: 'shader', icon: Sparkles },
  { id: 'script', icon: FileCode },
];
