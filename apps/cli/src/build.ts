import { resolve } from 'node:path';
import { openProject } from '@three-studio/project';
import { sidecarsIn, withoutSidecar } from './sidecars';
import { told, unread, type GameBuilder, type Terminal } from './terminal';

/**
 * The editor's build, into a folder, of the active build profile or of the one
 * of an id.
 *
 * What it refuses and most of what it warns of are the builder's own. The rest
 * is what a window shows as it opens a project: the files it could not read.
 *
 * @returns Yes: a build refused throws, in the words that say why.
 */
export async function build(
  { registries, playerRoots, print, say }: Terminal,
  builder: GameBuilder,
  path: string,
  out: string,
  profileId: string | null,
): Promise<true> {
  const warn = (text: string): void => say(told('Warning', text));

  const project = await openProject({ registries, playerRoots, onAssetsChanged: () => undefined }, path);
  // Before the build, which may refuse the profile for want of one of them.
  const { refusedScenes } = await project.load(null);
  refusedScenes.map(unread).forEach(warn);

  const sidecars = await sidecarsIn(project.path);
  const built = await builder.build(project, { profileId, folder: resolve(out) }, say);

  const { manifest } = await project.listAssets();
  [...manifest.refused.map(unread), ...withoutSidecar(manifest.assets, sidecars), ...built.warnings].forEach(warn);

  print(
    [
      `Profile  ${built.profile.name} (${built.profile.id})`,
      `Folder   ${built.folder}`,
      `Scenes   ${built.sceneCount}`,
      `Assets   ${built.assetCount}`,
      '',
      built.report,
    ].join('\n'),
  );
  return true;
}
