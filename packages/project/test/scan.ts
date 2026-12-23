import { scriptKind, type AssetManifest } from '@three-studio/core';
import type { ScriptBuildResult } from '@three-studio/host-api';
import { createAssetIndex } from '../src/assets/assetIndex';
import type { ProjectRegistries } from '../src/kinds/kindBackend';
import { compileScripts, type ScriptBuildPurpose } from '../src/scripts/scripts';

/*
 * A folder read as the project opening it reads it, for a test that has files
 * and no project, or that wants to see what a second opening finds.
 */

/** What is in `assets/`: a first look, its copies made, by an index made for it and let go of. */
export async function scanAssets(registries: ProjectRegistries, projectPath: string): Promise<AssetManifest> {
  return (await createAssetIndex({ registries, projectPath, onChanged: () => undefined }).snapshot()).manifest;
}

/** Every script of a folder compiled, from such a look. */
export async function buildScripts(
  registries: ProjectRegistries,
  projectPath: string,
  purpose: ScriptBuildPurpose = 'play',
): Promise<ScriptBuildResult> {
  const { assets } = await scanAssets(registries, projectPath);
  return compileScripts(projectPath, assets.filter(({ kind }) => kind === scriptKind.id), purpose);
}
