import { scriptKind } from '@three-studio/core';
import type { ScriptBuildResult } from '@three-studio/host-api';
import type { ProjectRegistries } from '../src/kinds/kindBackend';
import { compileScripts, type ScriptBuildPurpose } from '../src/scripts/compiler';
import { scanAssets } from './scan';

/** Every script of a folder compiled, from a first look at its assets, and how many they are. */
export async function buildScripts(
  registries: ProjectRegistries,
  projectPath: string,
  purpose: ScriptBuildPurpose = 'play',
): Promise<ScriptBuildResult & { readonly scriptCount: number }> {
  const { assets } = await scanAssets(registries, projectPath);
  const scripts = assets.filter(({ kind }) => kind === scriptKind.id);
  return { ...(await compileScripts(projectPath, scripts, purpose)), scriptCount: scripts.length };
}
