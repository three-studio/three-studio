import type {
  AssetEntry,
  BuildManifest,
  LibraryValues,
  SceneId,
  SettingsJson,
} from '@three-studio/core';
import { dirname } from 'node:path';
import { companionsOf } from '../assets/assetScan';
import type { ProjectRegistries } from '../kinds/kindBackend';
import { resolveInside } from '../paths';
import { readProject } from '../projectFile';
import { discoverScenes } from '../sceneScan';
import { assembleManifest } from './manifest';
import { bundleKinds, shippingOf, type BundledKind } from './shipping';

/**
 * A game as a window holds it, unsaved edits and all: the scene it starts on as
 * text, the documents each as the JSON of its file, the settings as overrides
 * by id. The rest is the project's files.
 */
export interface GameSource {
  /** Under the window's id and name for it, never the document's own. */
  readonly entry: { readonly id: SceneId; readonly name: string; readonly sceneJson: string };
  readonly libraries: LibraryValues;
  readonly settings: SettingsJson;
}

/** Text held in memory, or a file of the project by its absolute path. */
export type GameContent = { readonly text: string } | { readonly file: string };

export interface GameScene {
  readonly id: SceneId;
  readonly name: string;
  readonly content: GameContent;
}

export interface GameAsset {
  readonly entry: AssetEntry;
  /** The file that ships, absolute: the asset's smaller copy when it has one, else its source. */
  readonly file: string;
  /**
   * What the asset names beside it — a glTF's buffer, an OBJ's material library
   * —, each by the path the asset writes, with its file. Beside the source,
   * where the asset was written, never beside a copy.
   *
   * Read at the first call, once: thousands of models take a second to read, and
   * most games ask for few of them. An asset that cannot be read names nothing.
   */
  sideFiles(): Promise<readonly SideFile[]>;
}

export interface SideFile {
  readonly name: string;
  readonly file: string;
}

/** The one file a kind's assets ship as: the compiled scripts. */
export type GameBundle = Pick<BundledKind, 'kind' | 'fileName' | 'text'>;

/** Where whoever delivers a game puts each part, relative to `build.json`. */
export interface GamePlaces {
  scene(part: GameScene): string;
  asset(part: GameAsset): string;
  bundle(part: GameBundle): string;
}

/**
 * What a game holds, in parts: what there is, never where it goes. A launch
 * names its files by id and answers them from here; whoever writes a game in a
 * folder names them as it likes.
 */
export interface GameContents {
  /** The entry first: the player starts on it, and gives a shared name to the first scene that has it. */
  readonly scenes: readonly GameScene[];
  /** Those that ship as files: not a document, nor what goes in its kind's one file. */
  readonly assets: readonly GameAsset[];
  readonly bundles: readonly GameBundle[];
  /** `build.json`, once each part has its place. */
  manifest(at: GamePlaces): BuildManifest;
}

/**
 * What a game holds, from what a window holds and the project's files. Saves
 * nothing, and copies nothing.
 *
 * The bundles come first, so that a project whose scripts do not compile is
 * refused before anything else is read — as Play refuses it, and in the
 * exporter's words.
 *
 * @param assets The project's, as its files stand now, each with its copy.
 */
export async function gameContents(
  registries: ProjectRegistries,
  projectPath: string,
  assets: readonly AssetEntry[],
  { entry, libraries, settings }: GameSource,
): Promise<GameContents> {
  const bundles = await bundleKinds(registries, projectPath, assets, 'play');
  const found = await discoverScenes(projectPath);
  const { name: title } = await readProject(projectPath);

  const scenes: readonly GameScene[] = [
    /*
     * From memory, whatever file claims its id: a file removed in the Finder
     * under an open window leaves the scene on screen, and it is not listed a
     * second time. Every other scene after it, since a script can go to any. A
     * shadowed file is left out: its id answers to the first file by path order.
     */
    { id: entry.id, name: entry.name, content: { text: entry.sceneJson } },
    ...found.scenes
      .filter((scene) => scene.id !== entry.id && scene.shadowedBy === null)
      .map(({ id, name, path }) => ({ id, name, content: { file: resolveInside(projectPath, path) } })),
  ];

  /*
   * Every asset rather than what the scenes link to: a script can load any of
   * them by id, which no walk of the scenes can see — Play can, so a device has to.
   */
  const files = assets
    .filter((asset) => shippingOf(registries, asset) === 'file')
    .map((asset) => gameAsset(registries, projectPath, asset));

  return {
    scenes,
    assets: files,
    bundles,
    manifest: (at) =>
      assembleManifest({
        // The project's name: what a window holds runs no build profile to borrow a title from.
        title,
        // Play has every module the editor has, and what a window holds runs as Play does.
        modules: null,
        settings,
        scenes: scenes.map((part) => ({ id: part.id, name: part.name, path: at.scene(part) })),
        assets: files.map((part) => ({ entry: part.entry, path: at.asset(part) })),
        // Whole, and with Prefab Mode's unsaved edits in them: what Play would run.
        libraries,
        bundles: new Map(bundles.map((part) => [part.kind, at.bundle(part)])),
      }),
  };
}

function gameAsset(registries: ProjectRegistries, projectPath: string, entry: AssetEntry): GameAsset {
  const source = resolveInside(projectPath, entry.path);
  let sides: Promise<readonly SideFile[]> | undefined;
  return {
    entry,
    file: entry.importedPath === null ? source : resolveInside(projectPath, entry.importedPath),
    sideFiles: () => (sides ??= sideFilesOf(registries, source)),
  };
}

async function sideFilesOf(registries: ProjectRegistries, source: string): Promise<readonly SideFile[]> {
  let names: readonly string[];
  try {
    names = await companionsOf(registries, source);
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    try {
      return [{ name, file: resolveInside(dirname(source), name) }];
    } catch {
      // A name that leads out of the asset's folder is no file of a game.
      return [];
    }
  });
}
