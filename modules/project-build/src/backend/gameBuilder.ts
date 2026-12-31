import type { Project } from '@three-studio/project';
import { buildReport } from '@three-studio/project-build/host-api';
import { buildProfileOf, exportBuild, type BuildingHost } from './buildGame';
import { verifyBuild } from './folder/buildFiles';

/**
 * What a command line builds a game with, and compares one with the list it was
 * written with: the editor's build, told in words rather than to a window.
 */
export function gameBuilder(host: BuildingHost) {
  return {
    /** Builds the profile of an id, or the active one for `null`, into a folder. `onStep` hears each step once, as it begins. */
    async build(project: Project, to: { readonly profileId: string | null; readonly folder: string }, onStep: (step: string) => void) {
      let step = '';
      const chosen = await buildProfileOf(host.registries, project, to.profileId);
      const result = await exportBuild(host, project, chosen, to.folder, (progress) => {
        if (progress.step === step) return;
        step = progress.step;
        onStep(step);
      });
      const { profile, outputDir, sceneCount, assetCount, warnings } = result;
      return { profile, folder: outputDir, sceneCount, assetCount, report: buildReport(host.registries.assetKinds, result), warnings };
    },
    verify: verifyBuild,
  };
}
