import type { CoreRegistries } from '@three-studio/core';
import { buildReport } from '@three-studio/host-api';
import type { Project } from '../project';
import { verifyBuild } from './buildFiles';

/**
 * What a command line builds a game with, and compares one with the list it was
 * written with: the editor's build, told in words rather than to a window.
 */
export function gameBuilder(kinds: CoreRegistries['assetKinds']) {
  return {
    /** Builds the profile of an id, or the active one for `null`, into a folder. `onStep` hears each step once, as it begins. */
    async build(project: Project, to: { readonly profileId: string | null; readonly folder: string }, onStep: (step: string) => void) {
      let step = '';
      const result = await project.exportBuild(await project.buildProfile(to.profileId), to.folder, (progress) => {
        if (progress.step === step) return;
        step = progress.step;
        onStep(step);
      });
      const { profile, outputDir, sceneCount, assetCount, warnings } = result;
      return { profile, folder: outputDir, sceneCount, assetCount, report: buildReport(kinds, result), warnings };
    },
    verify: verifyBuild,
  };
}
