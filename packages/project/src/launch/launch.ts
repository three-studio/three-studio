import {
  createId,
  type AssetEntry,
  type AssetId,
  type BuildManifest,
  type ReceivedLaunch,
  type SceneEntry,
} from '@three-studio/core';
import { bundleKinds } from '../build/shipping';
import type { ProjectRegistries } from '../kinds/kindBackend';
import { readProject } from '../projectFile';
import { discoverScenes } from '../sceneScan';
import { launchManifest } from './launchManifest';

/**
 * What the device server answers from, for one launch.
 *
 * Everything a device asks for that is not a file on disk is held here,
 * computed once as the launch is made: a phone asks for `build.json`, the scene
 * and the bundle every time it restarts, and none of them change until the
 * next launch.
 */
export interface Launch {
  readonly id: string;
  /** When it was made, in milliseconds since the epoch. */
  readonly at: number;
  readonly projectPath: string;
  /** The entry scene's name, as the window shows it. */
  readonly sceneName: string;
  /** The window's id for the entry scene: the one id answered from memory. */
  readonly entryId: string;
  /** The scene on screen, as the window sent it. */
  readonly entryJson: string;
  /**
   * As `launchManifest` made it. Kept whole rather than written once: the
   * launch options a device's renderer reads are written into it as it is
   * served, and they may change while the launch runs.
   */
  readonly manifest: BuildManifest;
  /** The one file of each kind that ships as one — the compiled scripts —, by its path relative to `build.json`. */
  readonly bundles: ReadonlyMap<string, string>;
  /** Every asset a device may ask for, by id: those the manifest lists as files. */
  readonly assets: ReadonlyMap<AssetId, AssetEntry>;
  /** The project's scenes, for every one but the entry, which is read from disk when asked for. */
  readonly scenes: readonly SceneEntry[];
}

/**
 * A launch, from the editor's snapshot and the project's files.
 *
 * Saves nothing, and copies nothing. The bundles come first, so that a project
 * whose scripts do not compile is refused before anything else is read — as
 * Play refuses it, and in the exporter's words.
 *
 * @param assets The project's, as its files stand now, each with its copy.
 */
export async function prepareLaunch(
  registries: ProjectRegistries,
  projectPath: string,
  assets: readonly AssetEntry[],
  received: ReceivedLaunch,
): Promise<Launch> {
  const { snapshot, entryJson } = received;
  const bundles = await bundleKinds(registries, projectPath, assets, 'play');
  const { scenes } = await discoverScenes(projectPath);
  // The project's name, not a build profile's title: a launch runs no profile.
  const { name: title } = await readProject(projectPath);
  const manifest = launchManifest(registries, {
    snapshot,
    scenes,
    assets,
    title,
    bundles: new Map(bundles.map(({ kind, fileName }) => [kind, fileName])),
  });

  return {
    id: createId(),
    at: Date.now(),
    projectPath,
    sceneName: snapshot.entry.name,
    entryId: snapshot.entry.id,
    entryJson,
    manifest,
    bundles: new Map(bundles.map(({ fileName, text }) => [fileName, text])),
    assets: new Map(assets.filter(({ id }) => Object.hasOwn(manifest.assets, id)).map((asset) => [asset.id, asset])),
    scenes,
  };
}
