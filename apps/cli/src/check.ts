import {
  PROJECT_FILE_NAME,
  Registry,
  buildProfiles,
  collectSceneAssets,
  decodeProjectSettings,
  decodeScene,
  documentsOf,
  findScene,
  prefabKind,
  readDocument,
  scenesLoading,
  scenesPersistent,
  unknownComponentTypes,
  unwrap,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type ComponentHost,
  type CoreRegistries,
  type HeldDocuments,
  type Libraries,
  type LibraryTexts,
  type ProjectFile,
  type SceneEntry,
  type SceneId,
} from '@three-studio/core';
import { BundleRefused, openProject, type Project, type ProjectRegistries } from '@three-studio/project';
import { sidecarsIn, withoutSidecar } from './sidecars';
import { messageOf, told, unread, type Terminal } from './terminal';

/** What a check has found so far. An error is what fails it. */
interface Findings {
  readonly errors: string[];
  readonly warnings: string[];
}

/**
 * Reads all of a project and compiles what a build would, and builds nothing:
 * every scene whole and every document, where a window reads a scene as it opens
 * it and a build what one profile ships.
 *
 * Stricter than an export, which warns of an asset that is not there and ships
 * the rest, since eleven levels out of twelve are still a game: what is asked
 * here is whether the project is whole.
 *
 * @returns Whether it is. What is wrong is printed, each fault with its place.
 */
export async function check({ registries, playerRoots, print }: Terminal, path: string): Promise<boolean> {
  const host = { registries: makingNoCopy(registries), playerRoots, onAssetsChanged: () => undefined };
  const project = await openProject(host, path);
  const found: Findings = { errors: [], warnings: [] };

  const sidecars = await sidecarsIn(project.path);
  // Not `load`, which refuses a project with no scene it can show: each file
  // that is in the way of one is an answer here.
  const { project: file, scenes, refusedScenes } = await project.rescan();
  const { manifest, documents } = await project.listAssets();
  found.errors.push(...[...refusedScenes, ...manifest.refused].map(unread));

  const libraries = readLibraries(registries, manifest.assets, documents, found);
  await readScenes(registries, project, scenes, manifest.assets, libraries, found);
  await readSettings(registries, project, file, scenes, found);

  found.warnings.push(...withoutSidecar(manifest.assets, sidecars));
  const compiled = await compile(registries, project, found);

  for (const error of found.errors) print(told('Error', error));
  for (const warning of found.warnings) print(told('Warning', warning));
  const read = [counted(scenes.length, 'scene'), counted(manifest.assets.length, 'asset'), ...compiled];
  const wrong = [found.errors.length === 0 ? 'no error' : counted(found.errors.length, 'error')];
  if (found.warnings.length > 0) wrong.push(counted(found.warnings.length, 'warning'));
  print(`${read.join(', ')}: ${wrong.join(', ')}.`);
  return found.errors.length === 0;
}

/**
 * The registries, with no copy to make: nothing is drawn or shipped here, and
 * the copies of a fresh checkout are most of what opening it costs. The next
 * build makes them, since the project's index remembers nothing of a copy.
 */
function makingNoCopy(registries: ProjectRegistries): ProjectRegistries {
  const assetKindBackends: ProjectRegistries['assetKindBackends'] = new Registry('asset kind backend');
  for (const { copy, ...part } of registries.assetKindBackends.values()) assetKindBackends.register(part);
  return { ...registries, assetKindBackends };
}

/** The project's documents, each read by its kind. */
function readLibraries(
  registries: CoreRegistries,
  assets: readonly AssetEntry[],
  texts: LibraryTexts,
  { errors, warnings }: Findings,
): Libraries {
  const libraries = new Map<AssetKind, HeldDocuments>();
  for (const kind of registries.assetKinds.values()) {
    if (kind.library === undefined) continue;
    const documents = new Map<AssetId, unknown>();
    libraries.set(kind.id, { format: kind.library, documents });
    for (const { id, path } of assets.filter((asset) => asset.kind === kind.id)) {
      const text = texts[kind.id]?.[id];
      // A material written in TSL: an asset of a library's kind, and no document.
      if (text === undefined) continue;
      const decoded = readDocument(registries, kind, text, id);
      if (decoded.ok) documents.set(id, decoded.value);
      else errors.push(unread({ path, diagnostics: decoded.diagnostics }));
    }
  }
  const paths = new Map(assets.map(({ id, path }) => [id, path]));
  for (const [id, prefab] of documentsOf(libraries, prefabKind)) warnings.push(...unknownIn(paths.get(id) ?? id, prefab));
  return libraries;
}

/** Every scene, whole, with what it names. */
async function readScenes(
  registries: CoreRegistries,
  project: Project,
  scenes: readonly SceneEntry[],
  assets: readonly AssetEntry[],
  libraries: Libraries,
  { errors, warnings }: Findings,
): Promise<void> {
  const known = new Set(assets.map(({ id }) => id));
  for (const { path, shadowedBy } of scenes) {
    if (shadowedBy !== null) errors.push(`${path} holds the id of ${shadowedBy}, so nothing can name it.`);
    const decoded = decodeScene(registries, await project.readScene(path));
    if (!decoded.ok) {
      errors.push(unread({ path, diagnostics: decoded.diagnostics }));
      continue;
    }
    const scene = decoded.value;
    // The export's own walk, through the documents a scene names.
    for (const id of collectSceneAssets(registries, scene, libraries)) {
      if (!known.has(id)) errors.push(`${path} names the asset ${id}, which is not in the project.`);
    }
    warnings.push(...unknownIn(path, scene));
  }
}

/** What `project.json` names: its scenes, and the profile a build with no `--profile` is made of. */
async function readSettings(
  registries: CoreRegistries,
  project: Project,
  file: ProjectFile,
  scenes: readonly SceneEntry[],
  { errors }: Findings,
): Promise<void> {
  const settings = unwrap(decodeProjectSettings(registries, file.settings), PROJECT_FILE_NAME);
  const named: readonly (readonly [id: SceneId | null, how: string])[] = [
    [file.startScene, 'as its start scene'],
    [settings.get(scenesLoading), 'as its loading scene'],
    ...settings.get(scenesPersistent).map((id) => [id, 'as a persistent scene'] as const),
    ...settings.get(buildProfiles).flatMap((profile) => profile.scenes.map((id) => [id, `in the build profile "${profile.name}"`] as const)),
  ];
  for (const [id, how] of named) {
    if (id === null || findScene(scenes, id) !== undefined) continue;
    errors.push(`${PROJECT_FILE_NAME} names the scene ${id} ${how}, which is not in the project.`);
  }
  await project.buildProfile(null).catch((cause: unknown) => errors.push(messageOf(cause)));
}

/**
 * Makes the one file of each kind that ships as one, as a build does, for what
 * is said of it: a script that does not compile is as much a fault of the
 * project as a scene cut short.
 *
 * @returns How many assets each is made of, in words.
 */
async function compile(registries: ProjectRegistries, project: Project, { errors, warnings }: Findings): Promise<string[]> {
  const counts: string[] = [];
  for (const { id, label, plural } of registries.assetKinds.values()) {
    const part = registries.assetKindBackends.get(id);
    if (part?.bundle === undefined) continue;
    const assets = await project.assetsOf(id);
    counts.push(counted(assets.length, label.toLowerCase(), plural.toLowerCase()));
    try {
      const made = await part.bundle(project.path, assets, 'export');
      warnings.push(...(made?.warnings ?? []));
    } catch (cause) {
      errors.push(...(cause instanceof BundleRefused ? cause.faults : [messageOf(cause)]));
    }
  }
  return counts;
}

/** The components of a scene or a prefab that no part activated here defines, a module's or a later version's. */
function unknownIn(path: string, held: Required<ComponentHost>): string[] {
  const types = unknownComponentTypes(held);
  return types.length === 0 ? [] : [`${path} uses ${types.join(', ')}, which this version does not know: nothing of it is checked.`];
}

function counted(count: number, one: string, several = `${one}s`): string {
  return `${count} ${count === 1 ? one : several}`;
}
