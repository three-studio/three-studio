import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  ASSETS_DIR,
  BUILD_LAYOUT,
  LAUNCH_SNAPSHOT_VERSION,
  assertDefined,
  decodeBuildManifest,
  decodeJson,
  decodeScene,
  encodeLaunchSnapshot,
  receiveLaunch,
  unwrap,
  type AssetKind,
} from '@three-studio/core';
import type { BackendRegistries } from '../src/backend/registries';
import { createProject } from '../src/project';

/** An open project that holds these files, by their path in `assets/`, and what an export and a launch make of it. */
export async function projectWith(registries: BackendRegistries, files: Readonly<Record<string, string>>) {
  const root = await mkdtemp(join(tmpdir(), 'studio-shipping-'));
  await mkdir(join(root, 'player', 'player'), { recursive: true });
  await writeFile(join(root, 'player', 'index.html'), '<!doctype html>\n<html><head><title>Player</title></head><body></body></html>\n');
  await writeFile(join(root, 'player', 'modules.json'), '[]');
  await writeFile(join(root, 'player', 'player', 'main.js'), '// the player');
  const project = await createProject({ registries, playerRoots: [root], onAssetsChanged: () => undefined }, 'Races', root);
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
    /** The report of an export that ships every asset, into this folder of `root`; its page, the manifest it wrote, and the one file of a kind in it. */
    async exported(folder = 'out') {
      const out = join(root, folder);
      const everything = { ...(await project.buildProfile(null)), includeAllAssets: true };
      const report = await project.exportBuild(everything, out, () => undefined);
      const json = await readFile(join(out, BUILD_LAYOUT.manifest), 'utf8');
      const build = unwrap(decodeBuildManifest(unwrap(decodeJson(json), 'build.json')), 'build.json');
      const bundleOf = async (kind: AssetKind) => {
        const path = assertDefined(build.bundles[kind], `the one file of ${kind} in the build`);
        return { path, text: await readFile(join(out, BUILD_LAYOUT.game, path), 'utf8') };
      };
      return { ...report, out, page: await readFile(join(out, BUILD_LAYOUT.page), 'utf8'), build, bundleOf };
    },
    async launched() {
      const { scenes, sceneJson, project: file } = await project.load(null);
      const { id, name } = assertDefined(scenes[0], 'the project’s scene');
      const scene = unwrap(decodeScene(registries, sceneJson), 'Scene file');
      const snapshot = { version: LAUNCH_SNAPSHOT_VERSION, entry: { id, name, scene }, libraries: new Map(), settings: file.settings } as const;
      return project.prepareLaunch(receiveLaunch(registries, encodeLaunchSnapshot(registries, snapshot)));
    },
  };
}
