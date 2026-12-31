import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ASSETS_DIR, assertDefined } from '@three-studio/core';
import type { BackendRegistries } from '../src/backend/registries';
import { createProject } from '../src/project';

/** An open project that holds these files, by their path in `assets/`, and the two games made of it: of its files, and of what a window holds. */
export async function projectWith(registries: BackendRegistries, files: Readonly<Record<string, string>>) {
  const root = await mkdtemp(join(tmpdir(), 'studio-shipping-'));
  const project = await createProject({ registries, onAssetsChanged: () => undefined }, 'Races', root);
  const put = async (path: string, text: string): Promise<void> => {
    const file = join(project.path, ASSETS_DIR, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text, 'utf8');
  };
  for (const [path, text] of Object.entries(files)) await put(path, text);

  return {
    root,
    project,
    put,
    /** What a game made of its files holds, every asset in it. */
    async saved() {
      const { project: file } = await project.load(null);
      return project.gameFromFiles({ scenes: [file.startScene], everyAsset: true });
    },
    /** What the game a window launches holds, started on its scene as the file has it. */
    async game() {
      const { scenes, sceneJson, project: file } = await project.load(null);
      const { id, name } = assertDefined(scenes[0], 'the project’s scene');
      return project.gameContents({ entry: { id, name, sceneJson }, libraries: {}, settings: file.settings });
    },
  };
}
