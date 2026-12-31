import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import {
  activateCore,
  assertDefined,
  createEntity,
  decodeScene,
  insertEntity,
  serializeScene,
  unwrap,
  type AssetId,
  type ComponentDoc,
} from '@three-studio/core';
import { activateBackend, createBackendRegistries, createProject, type BackendRegistries } from '@three-studio/project';
import { run } from '../../apps/cli/src/run';
import type { GameBuilder } from '../../apps/cli/src/terminal';

/*
 * The command line as its root runs it, over a project of its own: a new one,
 * in a folder with room for a build. With the kernel's registries unless a test
 * brings its own, a module's in them.
 */

/** The kernel's registries, as the command line's root makes them before any module. */
function kernelRegistries(): BackendRegistries {
  const registries = createBackendRegistries();
  activateCore(registries);
  activateBackend(registries);
  return registries;
}

/**
 * `builderIn` gives what its root hands it to build a game with, made for the
 * folder it all lives in. None by default: what builds a game is a module's.
 */
export async function commandLine(
  registries: BackendRegistries = kernelRegistries(),
  builderIn: (root: string) => Promise<GameBuilder | null> = async () => null,
) {
  const root = await mkdtemp(join(tmpdir(), 'studio-cli-'));
  const builder = await builderIn(root);
  const project = await createProject({ registries, onAssetsChanged: () => undefined }, 'Races', root);

  async function runCommand(...args: string[]) {
    const printed: string[] = [];
    const said: string[] = [];
    const status = await run(args, {
      registries,
      builder,
      print: (text) => void printed.push(text),
      say: (text) => void said.push(text),
    });
    return { status, printed, said };
  }

  return {
    registries,
    root,
    project,
    /** A file of the project, by its path in it. */
    at: (path: string): string => join(project.path, ...path.split('/')),
    /** Where a build goes: a folder beside the project, not made yet. */
    out: join(root, 'out'),
    /** Runs one command, and answers its status with each text it printed and each it said. */
    run: runCommand,
    /** Puts one more entity in the project's scene, holding these components. */
    async place(...components: ComponentDoc[]): Promise<void> {
      const { scenePath, sceneJson } = await project.load(null);
      const scene = unwrap(decodeScene(registries, sceneJson), scenePath);
      insertEntity(scene, createEntity('Placed', components));
      await project.saveScene(scenePath, serializeScene(registries, scene));
    },
    /** The id a file of the project got as an asset. */
    async idOf(path: string): Promise<AssetId> {
      const { manifest } = await project.listAssets();
      return assertDefined(manifest.assets.find((asset) => asset.path === path), path).id;
    },
  };
}

/** Writes a file, and the folders it is in. */
export async function write(file: string, contents: string | Buffer): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, contents);
}

/** Everything a folder holds, by path; nothing for one that is not there. */
export async function contentsOf(folder: string): Promise<Record<string, string>> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
  const files = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
  return Object.fromEntries(await Promise.all(files.map(async (file) => [relative(folder, file), await readFile(file, 'latin1')] as const)));
}

export type CommandLine = Awaited<ReturnType<typeof commandLine>>;
