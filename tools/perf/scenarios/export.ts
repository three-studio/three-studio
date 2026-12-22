import { buildActiveProfile, buildProfiles } from '@three-studio/core';
import { projectSettings, readProject } from '@three-studio/project';
import { exportBuild } from '../../../apps/desktop/src/main/build/exportBuild';
import { builtInRegistries } from '../registries';

/** The project exported into `out` as File > Export for Web exports it: its active profile, and the player `repo` built. */
export async function exportProject(repo: string, project: string, out: string): Promise<void> {
  const registries = builtInRegistries();
  const settings = projectSettings(registries, project, await readProject(project));
  const profile = settings.get(buildProfiles).find((candidate) => candidate.id === settings.get(buildActiveProfile));
  if (!profile) throw new Error(`${project} has no active build profile`);
  await exportBuild(registries, project, profile, out, [repo]);
}
