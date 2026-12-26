import type { ProjectRegistries } from '@three-studio/project';
import { scriptKind } from '@three-studio/scripting/core';
import type { ScriptBuildResult } from '@three-studio/scripting/host-api';
import { scanAssets } from '../../../packages/project/test/scan';
import { compileScripts, type ScriptBuildPurpose } from '../src/backend/compiler';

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
