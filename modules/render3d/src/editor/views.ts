import { placeTemplate, type AssetKindView } from '@three-studio/editor';
import { createModelEntity } from '@three-studio/render3d/core';
import { Box, Palette, Sparkles } from 'lucide-react';

/**
 * A model, a material and a shader as the editor shows them. The model's
 * preview is imported when first asked for: it pulls in the loaders, which a
 * dialog of PNGs should not pay for, and is a chunk of its own in the build.
 */
export const views: readonly AssetKindView[] = [
  {
    id: 'model',
    icon: Box,
    preview: async () => new (await import('./importPreview')).ModelPreview(),
    place: (asset, at, ctx) => placeTemplate(ctx, asset, createModelEntity(asset.id, asset.name), at),
  },
  { id: 'material', icon: Palette },
  { id: 'shader', icon: Sparkles },
];
