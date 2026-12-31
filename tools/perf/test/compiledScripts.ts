import { assertDefined } from '@three-studio/core';
import { openProject } from '@three-studio/project';
import { projectHost } from '../registries';

/**
 * The one file Play and a device load a project's scripts from, compiled by
 * what the app registers for their kind, and how many they are. Rejects, in the
 * compiler's words, when one does not compile.
 */
export async function compiledScripts(path: string): Promise<{ readonly code: string; readonly count: number }> {
  const host = projectHost();
  const project = await openProject(host, path);
  const scripts = await project.assetsOf('script');
  const bundle = await host.registries.assetKindBackends.get('script')?.bundle?.(project.path, scripts, 'play');
  return { code: assertDefined(bundle, 'the scripts’ one file').text, count: scripts.length };
}
