import { openProject } from '@three-studio/project';
import { projectHost } from '../registries';

/** The project exported into `out` as File > Export for Web exports it: its active profile, and the player `repo` built. */
export async function exportProject(repo: string, path: string, out: string): Promise<void> {
  const project = await openProject(projectHost(repo), path);
  await project.exportBuild(await project.buildProfile(null), out, () => undefined);
}
