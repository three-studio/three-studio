import type { AssetManifest } from '@three-studio/core';
import { createAssetIndex } from '../src/assets/assetIndex';
import type { ProjectRegistries } from '../src/kinds/kindBackend';

/*
 * A folder read as the project opening it reads it, for a test that has files
 * and no project, or that wants to see what a second opening finds.
 */

/** What is in `assets/`: a first look, its copies made, by an index made for it and let go of. */
export async function scanAssets(registries: ProjectRegistries, projectPath: string): Promise<AssetManifest> {
  return (await createAssetIndex({ registries, projectPath, onChanged: () => undefined }).snapshot()).manifest;
}
