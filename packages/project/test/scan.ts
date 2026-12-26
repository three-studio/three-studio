import { scriptKind, type AssetManifest } from '@three-studio/core';
import type { ScriptBuildResult } from '@three-studio/host-api';
import { createAssetIndex } from '../src/assets/assetIndex';
import type { ProjectRegistries } from '../src/kinds/kindBackend';
import { compileScripts, type ScriptBuildPurpose } from '../src/scripts/compiler';

/*
 * A folder read as the project opening it reads it, for a test that has files
 * and no project, or that wants to see what a second opening finds.
 */

/** What is in `assets/`: a first look, its copies made, by an index made for it and let go of. */
export async function scanAssets(registries: ProjectRegistries, projectPath: string): Promise<AssetManifest> {
  return (await createAssetIndex({ registries, projectPath, onChanged: () => undefined }).snapshot()).manifest;
}

/** Every script of a folder compiled, from such a look, and how many they are. */
export async function buildScripts(
  registries: ProjectRegistries,
  projectPath: string,
  purpose: ScriptBuildPurpose = 'play',
): Promise<ScriptBuildResult & { readonly scriptCount: number }> {
  const { assets } = await scanAssets(registries, projectPath);
  const scripts = assets.filter(({ kind }) => kind === scriptKind.id);
  return { ...(await compileScripts(projectPath, scripts, purpose)), scriptCount: scripts.length };
}
