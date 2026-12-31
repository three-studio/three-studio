import { readFile } from 'node:fs/promises';
import {
  collectSceneAssets,
  decodeScene,
  documentsOf,
  eachComponent,
  encodeLibraries,
  findScene,
  formatDiagnostics,
  prefabKind,
  scenesLoading,
  scenesPersistent,
  serializeScene,
  unknownComponentTypes,
  unwrap,
  withSetting,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type Libraries,
  type SceneDoc,
  type SceneEntry,
  type SceneId,
} from '@three-studio/core';
import { AssetError } from '../assets/assetFiles';
import { readLibraries } from '../assets/assetLibraries';
import type { ProjectRegistries } from '../kinds/kindBackend';
import { resolveInside } from '../paths';
import { projectSettings, readProject } from '../projectFile';
import { discoverScenes } from '../sceneScan';
import { gameAsset, manifestOf, type GameContents, type GameScene } from './contents';
import { bundleKinds, shippingOf } from './shipping';

/** What whoever builds a game chooses of the project. */
export interface GameChoice {
  /** Scenes of the project, the entry first. The loading scene and the persistent ones come with any choice. */
  readonly scenes: readonly SceneId[];
  /** Every asset of the project, for a script that loads one from its code; else those the scenes reach. */
  readonly everyAsset: boolean;
}

/** A scene of a game made from files, held whole: read once, to walk it and to deliver it. */
export interface SavedScene extends GameScene {
  readonly content: { readonly text: string };
}

/** What a game made from the project's files holds, and what whoever builds one is told of it. */
export interface SavedGame extends GameContents {
  readonly scenes: readonly SavedScene[];
  /** The scenes it starts on: its entry, and the persistent ones beside it. */
  readonly startsOn: ReadonlySet<SceneId>;
  /** What its scenes and its documents hold components of, and the kinds of its assets. */
  readonly uses: { readonly types: ReadonlySet<string>; readonly kinds: ReadonlySet<AssetKind> };
  /** Every asset in it, whichever way it ships: a file, a document of the manifest, part of its kind's one file. */
  readonly assetCount: number;
  /** What the files name and the project no longer has, or cannot read: the game goes without it. */
  readonly warnings: readonly string[];
}

/**
 * What a game holds, from the project's files alone: no window's unsaved edits,
 * so that the same files make the same game on any machine.
 *
 * A window's game is `gameContents`'s. The two answer the same parts, and stay
 * two doors: a launch reads its entry and its documents from a window and ships
 * everything, a build reads all of it from the disk and ships what is reached,
 * and one door would choose between the two at every line.
 *
 * @param assetsNow The project's, as its files stand now, each with its copy.
 *   Asked once the scenes are read, so that one that does not read costs no copy.
 */
export async function gameFromFiles(
  registries: ProjectRegistries,
  projectPath: string,
  assetsNow: () => Promise<readonly AssetEntry[]>,
  choice: GameChoice,
): Promise<SavedGame> {
  const project = await readProject(projectPath);
  const settings = projectSettings(registries, projectPath, project);
  const { scenes: known } = await discoverScenes(projectPath);
  const { scenes, loading, persistent, warnings } = await chosenScenes(
    registries,
    projectPath,
    known,
    choice.scenes,
    settings.get(scenesLoading),
    settings.get(scenesPersistent),
  );

  const assets = await assetsNow();
  const libraries = await readLibraries(registries, projectPath, assets);
  const reached = reachedAssets(registries, scenes, assets, libraries, choice.everyAsset);
  warnings.push(...reached.warnings);

  // Only what a shipped scene links to. An unused material or prefab asset is
  // no more part of a game than an unused texture is.
  const shipped: Libraries = new Map(
    [...libraries].map(([kind, { format, documents }]) => [kind, { format, documents: pick(documents, reached.ids) }]),
  );
  warnings.push(...unknownTypes(scenes, shipped));

  // Not a kind nothing here names an asset of: a game that runs no script is
  // not refused for one that does not compile, nor made to carry them.
  const bundles = await bundleKinds(registries, projectPath, assets.filter(({ kind }) => reached.kinds.has(kind)), 'export');
  warnings.push(...bundles.flatMap((bundle) => bundle.warnings ?? []));

  const files = reached.files.map((entry) => gameAsset(registries, projectPath, entry));
  const parts: readonly SavedScene[] = scenes.map(({ entry, scene }) => ({
    id: entry.id,
    name: entry.name,
    content: { text: serializeScene(registries, scene) },
  }));

  return {
    scenes: parts,
    startsOn: new Set([...parts.slice(0, 1).map(({ id }) => id), ...persistent]),
    assets: files,
    bundles,
    uses: { types: typesOf(scenes, shipped), kinds: reached.kinds },
    assetCount:
      files.length +
      [...shipped.values()].reduce((count, { documents }) => count + documents.size, 0) +
      bundles.reduce((count, bundle) => count + bundle.assetCount, 0),
    warnings,
    manifest: manifestOf({
      title: project.name,
      // The project's as found, every id kept — the player reads those its
      // build registers — with the game's own loading scene, `null` when its
      // scene does not ship, and the persistent scenes it ships.
      settings: withSetting(withSetting(project.settings, scenesLoading, loading), scenesPersistent, persistent),
      scenes: parts,
      assets: files,
      libraries: encodeLibraries(registries, shipped),
      bundles,
    }),
  };
}

interface ReadScene {
  readonly entry: SceneEntry;
  readonly scene: SceneDoc;
}

/** The scenes a game ships, read, in their order: those chosen, then the loading scene, then the persistent ones. */
async function chosenScenes(
  registries: ProjectRegistries,
  projectPath: string,
  known: readonly SceneEntry[],
  chosen: readonly SceneId[],
  wantedLoading: SceneId | null,
  wantedPersistent: readonly SceneId[],
): Promise<{ scenes: ReadScene[]; loading: SceneId | null; persistent: SceneId[]; warnings: string[] }> {
  const warnings: string[] = [];
  const scenes: ReadScene[] = [];
  const ship = async (entry: SceneEntry): Promise<void> => {
    if (scenes.some((shipped) => shipped.entry.id === entry.id)) return;
    try {
      const text = await readFile(resolveInside(projectPath, entry.path), 'utf8');
      scenes.push({ entry, scene: unwrap(decodeScene(registries, text), entry.path) });
    } catch (cause) {
      throw new AssetError(`Scene "${entry.name}" could not be read: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  };

  for (const id of chosen) {
    const entry = findScene(known, id);
    // Whoever chose read the project's list: one that is not in it went since.
    if (entry === undefined) throw new AssetError(`The project has no scene ${id}.`);
    await ship(entry);
  }
  const [first] = scenes;
  // The player loads the first scene of the manifest before anything else, and
  // a manifest naming none is a black page rather than a message.
  if (first === undefined) throw new AssetError('A game starts on a scene, and none was chosen.');

  /*
   * The loading scene ships with the game, chosen or not.
   *
   * It is one of the project's settings, and it used to be named in the
   * manifest without being shipped: the player then reported, at every scene
   * change, a loading scene it could not read. After those chosen, so it is
   * never mistaken for the entry. One the project no longer has is said once,
   * here, and the game has none.
   */
  const loading = wantedLoading === null ? undefined : findScene(known, wantedLoading);
  if (loading !== undefined) await ship(loading);
  else if (wantedLoading !== null) {
    warnings.push(`The loading scene (${wantedLoading}) is not in the project any more, so this build has none.`);
  }

  /*
   * The persistent scenes too: the game loads them beside every level, and one
   * without them would say at its start that it could not read them. Last, so
   * that none is ever taken for the entry; their assets go with them, as every
   * shipped scene's do. One the project no longer has is said, and the game
   * runs without it.
   */
  const persistent: SceneId[] = [];
  for (const wanted of new Set(wantedPersistent)) {
    const entry = findScene(known, wanted);
    if (entry === undefined) {
      warnings.push(`The persistent scene (${wanted}) is not in the project any more, so this build runs without it.`);
      continue;
    }
    persistent.push(entry.id);
    await ship(entry);
  }
  if (persistent.includes(first.entry.id)) {
    warnings.push(
      `The entry scene "${first.entry.name}" is persistent: this build runs it as the active scene, and its first switch replaces it.`,
    );
  }
  return { scenes, loading: loading?.id ?? null, persistent, warnings };
}

/** The assets a game ships, by id, those of them that are files of their own, and their kinds. */
function reachedAssets(
  registries: ProjectRegistries,
  scenes: readonly ReadScene[],
  assets: readonly AssetEntry[],
  libraries: Awaited<ReturnType<typeof readLibraries>>,
  everyAsset: boolean,
): { ids: readonly AssetId[]; files: readonly AssetEntry[]; kinds: ReadonlySet<AssetKind>; warnings: readonly string[] } {
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  // Unreal's "cook everything in the project" against cooking only what is
  // reached: a script can load an asset from code, which no walk can see. What
  // a script was handed in the inspector the walk does see, given the
  // project's ids to tell an asset from a sentence.
  const all = new Set(byId.keys());
  // Sorted, so that whoever delivers the game meets them in one order on every machine.
  const ids = [
    ...(everyAsset ? all : new Set(scenes.flatMap(({ scene }) => [...collectSceneAssets(registries, scene, libraries, all)]))),
  ].sort();

  // Each the one way its kind ships: a file here, a document in the manifest, or
  // its kind's one file, which holds every asset of the kind once one is named.
  const files: AssetEntry[] = [];
  const kinds = new Set<AssetKind>();
  const warnings: string[] = [];
  for (const id of ids) {
    const entry = byId.get(id);
    if (entry === undefined) {
      warnings.push(`Asset ${id} is referenced by a scene but is not in the project.`);
      continue;
    }
    kinds.add(entry.kind);
    const shipping = shippingOf(registries, entry);
    if (shipping === 'file') files.push(entry);
    // A document that was refused, or gone before it was read, ships nowhere: a
    // prefab's instances are empty and a material's links play their own values,
    // as in the editor, which names the file too.
    const library = libraries.get(entry.kind);
    if (shipping === 'document' && library?.documents.has(id) !== true) {
      const label = registries.assetKinds.get(entry.kind)?.label ?? entry.kind;
      const faults = library?.refused.get(id)?.diagnostics ?? [];
      const said = `${label} ${entry.path} could not be read and is not in this build`;
      warnings.push(formatDiagnostics(faults.length > 0 ? `${said}:` : `${said}.`, faults));
    }
  }
  return { ids, files, kinds, warnings };
}

/**
 * A component of a type nobody here knows — a module that is not there, a newer
 * editor's —, said: it is kept as found, and opaque. What it needs cannot ship,
 * and a scene that works in the editor that has the module should not fail in
 * silence everywhere else.
 */
function unknownTypes(scenes: readonly ReadScene[], libraries: Libraries): string[] {
  return [
    ...scenes.map(({ entry, scene }) => [`Scene "${entry.name}"`, scene] as const),
    ...[...documentsOf(libraries, prefabKind)].map(([id, prefab]) => [`Prefab ${id}`, prefab] as const),
  ].flatMap(([label, host]) => {
    const unknown = unknownComponentTypes(host);
    if (unknown.length === 0) return [];
    return [
      `${label} uses ${unknown.join(', ')}, which this editor does not know: whatever ` +
        'assets those components need are not in the build.',
    ];
  });
}

/** The type of every component a game holds, a prefab only a script places among them. */
function typesOf(scenes: readonly ReadScene[], libraries: Libraries): Set<string> {
  const types = new Set<string>();
  for (const { scene } of scenes) for (const [, { type }] of eachComponent(scene)) types.add(type);
  for (const { format, documents } of libraries.values()) {
    for (const document of documents.values()) for (const { type } of format.components?.(document) ?? []) types.add(type);
  }
  return types;
}

/** The entries of `source` named in `ids`: an id the library does not hold is not one of them. */
function pick<T>(source: ReadonlyMap<AssetId, T>, ids: readonly AssetId[]): Map<AssetId, T> {
  const picked = new Map<AssetId, T>();
  for (const id of ids) {
    const held = source.get(id);
    if (held !== undefined) picked.set(id, held);
  }
  return picked;
}
