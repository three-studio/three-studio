import { posix } from 'node:path';
import {
  assertDefined,
  encodeLibraries,
  materialKind,
  physicsMaterialKind,
  prefabKind,
  type AssetEntry,
  type AssetKind,
  type BuildManifest,
  type HeldDocuments,
  type LaunchSnapshot,
  type SceneEntry,
  type SceneId,
} from '@three-studio/core';
import { assembleManifest } from '../build/manifest';
import { shippingOf } from '../build/shipping';
import type { ProjectRegistries } from '../kinds/kindBackend';

/** What a launch is made of: the editor's memory, and what was read from disk for it. */
export interface LaunchContents {
  snapshot: LaunchSnapshot;
  /** The project's scenes as `discoverScenes` lists them, which is path order. */
  scenes: readonly SceneEntry[];
  /** Every asset in the project, as a scan lists them. */
  assets: readonly AssetEntry[];
  /** The project's name: a launch runs no build profile to borrow a title from. */
  title: string;
  /** The name of each file a kind's assets ship as. */
  bundles: ReadonlyMap<AssetKind, string>;
}

/**
 * Where a launch serves an asset, relative to `build.json`: `assets/`, its id,
 * then its source's file name.
 *
 * The id is how the server finds it, so the name never has to be looked up.
 * The source's name even when a scaled copy is what is served, as an export
 * names its copies: the extension is what picks the player's loader, and the
 * model's companions — a glTF's buffer, an OBJ's material file — are named
 * relative to the source, beside which the server finds them.
 */
export function launchAssetPath(entry: AssetEntry): string {
  return `assets/${entry.id}/${posix.basename(entry.path)}`;
}

/**
 * Where a launch serves a scene, relative to `build.json`: its id, as a file.
 *
 * A launch answers scenes by id — the entry from the editor's memory, every
 * other from its file — so the path only has to carry the id back to the
 * server. An export names its scenes by their content instead; a launch is
 * served `no-store` and its entry is not a file at all, so a content name would
 * buy nothing here.
 */
export function launchScenePath(sceneId: SceneId): string {
  return `scenes/${sceneId}.json`;
}

/**
 * The `build.json` a device runs, from what is on screen.
 *
 * Pure: the caller reads the disk — the scene list, one scan, the kinds'
 * bundles, the project's name — and this decides what the manifest lists. What
 * the manifest *says* about it is `assembleManifest`'s, as for an export.
 */
export function launchManifest(registries: ProjectRegistries, contents: LaunchContents): BuildManifest {
  const { snapshot, scenes, assets, title, bundles } = contents;
  const { entry } = snapshot;
  return assembleManifest({
    title,
    settings: snapshot.settings,
    /*
     * The entry first, under the window's id and name, then every other scene:
     * Play can go to any of them, and so must a device. The entry is always
     * answered from the snapshot, so it needs no file of its own, and its file
     * is not listed a second time. A shadowed file is left out: its id answers
     * to the first file by path order, which is the one served.
     */
    scenes: [
      { id: entry.id, name: entry.name },
      ...scenes.filter((scene) => scene.id !== entry.id && scene.shadowedBy === null),
    ].map(({ id, name }) => ({ id, name, path: launchScenePath(id) })),
    /*
     * Every asset rather than what the scenes link to: a script can load any
     * of them by id, which no walk of the scenes can see — Play can, so a
     * device has to.
     */
    assets: assets
      .filter((asset) => shippingOf(registries, asset) === 'file')
      .map((asset) => ({ entry: asset, path: launchAssetPath(asset) })),
    // Whole, and with Prefab Mode's unsaved edits in them: what Play would run.
    libraries: encodeLibraries(
      registries,
      new Map<AssetKind, HeldDocuments>([
        [materialKind.id, { format: assertDefined(materialKind.library, 'the materials'), documents: snapshot.materials }],
        [physicsMaterialKind.id, { format: assertDefined(physicsMaterialKind.library, 'the physics materials'), documents: snapshot.physicsMaterials }],
        [prefabKind.id, { format: assertDefined(prefabKind.library, 'the prefabs'), documents: snapshot.prefabs }],
      ]),
    ),
    bundles,
  });
}
