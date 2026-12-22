import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { posix } from 'node:path';
import {
  ASSETS_DIR,
  assetKindInfo,
  defaultSettings,
  emptyAssetChange,
  formatDiagnostics,
  isAssetKindId,
  safeFileName,
  type AssetChange,
  type AssetId,
  type AssetKindDefinition,
  type AssetManifest,
  type AssetSettings,
  type CoreRegistries,
  type LibraryFormat,
  type RefusedFile,
} from '@three-studio/core';
import { resolveInside } from '../paths';
import { AssetError, foldersTo, hashFile, uniqueFileName } from './assetFiles';
import { newAssetMeta, readAssetMeta, writeAssetMeta } from './assetScan';

/*
 * The documents of every library kind — the kinds the editor writes as well as
 * reads: materials, physics materials and prefabs, and a module's.
 *
 * Each kind's format says how a document is filed (`LibraryFormat`); this file
 * reads, creates and saves any of them by it, and names none. A document is
 * read whole, in one pass per kind, because the binder builds a mesh and
 * expands a prefab synchronously: a material fetched per reference would leave
 * the mesh untextured for a frame, and a scene with a hundred of them would do
 * a hundred round trips.
 */

type LibraryKind = AssetKindDefinition<AssetSettings, unknown, CoreRegistries>;

/** A kind's definition and its format, from an id a window sent: refused, in words, when it is no library kind. */
function libraryOf(registries: CoreRegistries, kind: string): { definition: LibraryKind; format: LibraryFormat<unknown, CoreRegistries> } {
  const definition = isAssetKindId(kind) ? registries.assetKinds.get(kind) : undefined;
  const format = definition?.library;
  if (definition === undefined || format === undefined) throw new AssetError(`"${kind}" is no asset kind with a library.`);
  return { definition, format };
}

/**
 * Each document of `kind` the manifest lists, as its file's text, by asset id.
 * Only the files its format's suffix names: a TSL material is a material, and
 * no document. A file gone by the time it is read is left out.
 */
async function documentTexts(
  projectPath: string,
  kind: LibraryKind,
  manifest: AssetManifest,
): Promise<Map<AssetId, { readonly path: string; readonly text: string }>> {
  const texts = new Map<AssetId, { readonly path: string; readonly text: string }>();
  const suffix = kind.library?.suffix;
  if (suffix === undefined) return texts;
  await Promise.all(
    manifest.assets
      .filter((asset) => asset.kind === kind.id && asset.path.endsWith(suffix))
      .map(async (asset) => {
        try {
          texts.set(asset.id, { path: asset.path, text: await readFile(resolveInside(projectPath, asset.path), 'utf8') });
        } catch {
          // Gone between the scan and the read: nothing to decode or to name.
        }
      }),
  );
  return texts;
}

/**
 * Every library kind's documents, each file's text, by kind id then asset id:
 * what a window reads and decodes itself, with its own registries, so that a
 * document it refuses is one it can name to its author with why. Every library
 * kind has its record, empty when it has no document.
 *
 * @param manifest What the project holds of `assets/`: no kind walks it again.
 */
export async function readLibraryTexts(
  registries: CoreRegistries,
  projectPath: string,
  manifest: AssetManifest,
): Promise<Record<string, Record<string, string>>> {
  const kinds = registries.assetKinds.values().filter((kind) => kind.library !== undefined);
  const read = await Promise.all(kinds.map((kind) => documentTexts(projectPath, kind, manifest)));
  return Object.fromEntries(
    kinds.map((kind, at) => [kind.id, Object.fromEntries([...(read[at] ?? [])].map(([id, { text }]) => [id, text]))]),
  );
}

/**
 * The documents of one library kind, decoded, by asset id, and those it
 * refuses with why: for a reader in this process — the build. One that does
 * not decode — of another format, which nothing converts, or with a field this
 * build cannot read — is left out and must not cost the others: what links it
 * plays its own values, and a prefab's instances are empty and say so.
 */
export async function readLibrary<D>(
  registries: CoreRegistries,
  projectPath: string,
  kind: AssetKindDefinition<AssetSettings, D, CoreRegistries>,
  manifest: AssetManifest,
): Promise<{ documents: Map<AssetId, D>; refused: Map<AssetId, RefusedFile> }> {
  const documents = new Map<AssetId, D>();
  const refused = new Map<AssetId, RefusedFile>();
  const format = kind.library;
  if (format === undefined) return { documents, refused };
  for (const [id, { path, text }] of await documentTexts(projectPath, kind, manifest)) {
    const decoded = format.read(registries, text, id);
    if (decoded.ok) documents.set(id, decoded.value);
    else refused.set(id, { path, diagnostics: decoded.diagnostics });
  }
  return { documents, refused };
}

/**
 * A window's document read as a file of its kind, with this process's
 * registries, and written back by its format: what reaches the disk is what a
 * reader will read, never the bytes a window chose. A document refused rejects
 * the call, naming each fault.
 */
function fileText(registries: CoreRegistries, format: LibraryFormat<unknown, CoreRegistries>, label: string, text: string, assetId: AssetId): string {
  const decoded = format.read(registries, text, assetId);
  if (!decoded.ok) throw new AssetError(formatDiagnostics(`${label} could not be written:`, decoded.diagnostics));
  return format.write(registries, decoded.value);
}

/**
 * Writes a new document of `kind` and its sidecar under `assetId`, the window's:
 * a prefab's own, which its document is read under, or the
 * one an undone creation had, which what the undo put back already names.
 */
export async function createDocument(
  registries: CoreRegistries,
  projectPath: string,
  kind: string,
  name: string,
  text: string,
  assetId: AssetId,
): Promise<AssetChange> {
  const { definition, format } = libraryOf(registries, kind);
  const content = fileText(registries, format, definition.label, text, assetId);
  const info = assetKindInfo(registries).get(definition.id);
  if (info === undefined) throw new AssetError(`No importer files a ${definition.label.toLowerCase()}.`);
  const directory = posix.join(ASSETS_DIR, info.directory);
  await mkdir(resolveInside(projectPath, directory), { recursive: true });

  const safe = safeFileName(name) || definition.label;
  const fileName = await uniqueFileName(projectPath, directory, `${safe}${format.suffix}`, format.suffix);
  const path = posix.join(directory, fileName);
  const file = resolveInside(projectPath, path);
  await writeFile(file, content, 'utf8');

  // The sidecar carries the id every scene will reference, so it is written
  // here rather than left to the next scan to invent.
  const meta = newAssetMeta(registries, definition.id, assetId, await hashFile(file), defaultSettings(registries, definition.id, fileName));
  await writeAssetMeta(file, meta);
  return { ...emptyAssetChange(), addedFolders: foldersTo(info.directory), read: [path] };
}

/**
 * Overwrites a document of `kind` in place, under its sidecar's id. Refused
 * when the file is none of the kind's documents: a window naming a texture
 * here would otherwise write a material over it.
 */
export async function saveDocument(
  registries: CoreRegistries,
  projectPath: string,
  kind: string,
  assetPath: string,
  text: string,
): Promise<AssetChange> {
  const { definition, format } = libraryOf(registries, kind);
  const file = resolveInside(projectPath, assetPath);
  const meta = await readAssetMeta(registries, file);
  if (meta?.kind !== definition.id || !file.endsWith(format.suffix)) {
    throw new AssetError(`${assetPath} is not a ${definition.label.toLowerCase()} asset.`);
  }
  await writeFile(file, fileText(registries, format, definition.label, text, meta.id), 'utf8');
  // The hash names the content, so leaving it stale would make a later
  // duplicate check compare against a file that no longer exists.
  await writeAssetMeta(file, { ...meta, hash: await hashFile(file) });
  return { ...emptyAssetChange(), read: [assetPath] };
}
