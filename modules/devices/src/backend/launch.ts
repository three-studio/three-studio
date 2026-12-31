import { posix } from 'node:path';
import { createId, type BuildManifest } from '@three-studio/core';
import type { GameAsset, GameContent, GamePlaces, GameSource, Project } from '@three-studio/project';

/**
 * What the server answers from, for one launch.
 *
 * What is not a file on disk is held here, made once as the launch is: a phone
 * asks for `build.json`, the scene and the bundles every time it restarts, and
 * none of them change until the next launch.
 */
export interface Launch {
  readonly id: string;
  /** When it was made, in milliseconds since the epoch. */
  readonly at: number;
  readonly projectPath: string;
  /** The entry scene's name, as the window shows it. */
  readonly sceneName: string;
  /**
   * Kept whole rather than written once: the launch options a device's
   * renderer reads are written into it as it is served, and they may change
   * while the launch runs.
   */
  readonly manifest: BuildManifest;
  /** What is at a path relative to `build.json`, or `null`: nothing but what the launch named, or a model beside it. */
  find(path: string): Promise<GameContent | null>;
}

/** The folder an asset is served from: its id, so that two files of one name never meet. */
const folderOf = ({ entry }: GameAsset): string => `assets/${entry.id}`;

/**
 * Where a launch serves each part. By id, where a build names its files by
 * their content: a launch's entry is no file, and its texts are never kept.
 *
 * An asset under its source's name even when its smaller copy is served: the
 * extension is what picks the player's loader, and what a model names beside it
 * is named relative to its source.
 */
export const LAUNCH_PLACES: GamePlaces = {
  scene: ({ id }) => `scenes/${id}.json`,
  asset: (part) => `${folderOf(part)}/${posix.basename(part.entry.path)}`,
  bundle: ({ fileName }) => fileName,
};

/**
 * A launch, from what a window holds. A path is found in a table of what the
 * launch named, never taken apart, so a request can name nothing else.
 */
export async function createLaunch(project: Pick<Project, 'path' | 'gameContents'>, source: GameSource): Promise<Launch> {
  const game = await project.gameContents(source);
  const table = new Map<string, GameContent>([
    ...game.scenes.map((part) => [LAUNCH_PLACES.scene(part), part.content] as const),
    ...game.assets.map((part) => [LAUNCH_PLACES.asset(part), { file: part.file }] as const),
    ...game.bundles.map((part) => [LAUNCH_PLACES.bundle(part), { text: part.text }] as const),
  ]);
  const folders = new Map(game.assets.map((part) => [folderOf(part), part]));

  return {
    id: createId(),
    at: Date.now(),
    projectPath: project.path,
    sceneName: source.entry.name,
    manifest: game.manifest(LAUNCH_PLACES),
    async find(path) {
      const named = table.get(path);
      if (named !== undefined) return named;
      // What an asset names beside it is known once the asset is read, which
      // waits until a device asks for something in its folder.
      for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) {
        const folder = path.slice(0, end);
        const side = (await folders.get(folder)?.sideFiles())?.find(({ name }) => `${folder}/${name}` === path);
        if (side !== undefined) return { file: side.file };
      }
      return null;
    },
  };
}
