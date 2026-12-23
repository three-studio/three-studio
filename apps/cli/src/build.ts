import { resolve } from 'node:path';
import { formatDiagnostics, type RefusedFile } from '@three-studio/core';
import { buildSizeTable } from '@three-studio/host-api';
import { openProject } from '@three-studio/project';
import { sidecarsIn, withoutSidecar } from './sidecars';
import { told, type Terminal } from './terminal';

/**
 * The editor's export, into a folder, of the active build profile or of the one
 * of an id.
 *
 * What it refuses and most of what it warns of are the export's own. The rest is
 * what a window shows as it opens a project: the files it could not read.
 */
export async function build(
  { registries, playerRoots, print, say }: Terminal,
  path: string,
  out: string,
  profileId: string | null,
): Promise<void> {
  const warn = (text: string): void => say(told('Warning', text));

  const project = await openProject({ registries, playerRoots, onAssetsChanged: () => undefined }, path);
  const profile = await project.buildProfile(profileId);
  // Before the export, which may refuse the profile for want of one of them.
  const { refusedScenes } = await project.load(null);
  refusedScenes.map(unread).forEach(warn);

  const sidecars = await sidecarsIn(project.path);
  let step = '';
  const result = await project.exportBuild(profile, resolve(out), (progress) => {
    if (progress.step === step) return;
    step = progress.step;
    say(step);
  });

  const { manifest } = await project.listAssets();
  [...manifest.refused.map(unread), ...withoutSidecar(manifest.assets, sidecars), ...result.warnings].forEach(warn);

  print(
    [
      `Profile  ${profile.name} (${profile.id})`,
      `Folder   ${result.outputDir}`,
      `Scenes   ${result.sceneCount}`,
      `Assets   ${result.assetCount}`,
      '',
      buildSizeTable(registries.assetKinds, result.size),
    ].join('\n'),
  );
}

function unread({ path, diagnostics }: RefusedFile): string {
  return formatDiagnostics(`${path} could not be read:`, diagnostics);
}
