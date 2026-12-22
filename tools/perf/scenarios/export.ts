import { buildActiveProfile } from '@three-studio/core';
import { openProject, projectSettings, readProject } from '@three-studio/project';
import { projectHost } from '../registries';

/** The project exported into `out` as File > Export for Web exports it: its active profile, and the player `repo` built. */
export async function exportProject(repo: string, path: string, out: string): Promise<void> {
  const host = projectHost(repo);
  const project = await openProject(host, path);
  const active = projectSettings(host.registries, path, await readProject(path)).get(buildActiveProfile);
  await project.exportBuild({ [active]: out }, () => undefined);
}
