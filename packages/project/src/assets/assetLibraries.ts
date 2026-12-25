import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { posix } from 'node:path';
import {
  ASSETS_DIR,
  assetKindInfo,
  defaultSettings,
  formatDiagnostics,
  isAssetKindId,
  readDocument,
  safeFileName,
  writeDocument,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type CoreRegistries,
  type HeldDocuments,
  type LibraryKind,
  type LibraryTexts,
  type RefusedFile,
} from '@three-studio/core';
import { emptyAssetChange, type AssetChange } from './assetChange';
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

/** A library kind from an id a window sent, with its files' suffix: refused, in words, when it is none. */
function libraryOf(registries: CoreRegistries, id: string): { kind: LibraryKind<unknown>; suffix: string } {
  const kind = isAssetKindId(id) ? registries.assetKinds.get(id) : undefined;
  if (kind?.library === undefined) throw new AssetError(`"${id}" is no asset kind with a library.`);
  return { kind, suffix: kind.library.suffix };
}

/**
 * Whether an asset is one of its kind's documents: a file its format's suffix
 * names. A TSL material is a material, and no document.
 */
export function isDocument({ assetKinds }: CoreRegistries, { kind, path }: AssetEntry): boolean {
  const suffix = assetKinds.get(kind)?.library?.suffix;
  return suffix !== undefined && path.endsWith(suffix);
}

/** Each document of `kind` among `assets`, as its file's text, by asset id. A file gone by the time it is read is left out. */
async function documentTexts(
  registries: CoreRegistries,
  projectPath: string,
  kind: AssetKind,
  assets: readonly AssetEntry[],
): Promise<Map<AssetId, { readonly path: string; readonly text: string }>> {
  const texts = new Map<AssetId, { readonly path: string; readonly text: string }>();
  await Promise.all(
    assets
      .filter((asset) => asset.kind === kind && isDocument(registries, asset))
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
 * The library documents among `assets`, each file's text: what a window reads
 * and decodes itself, with its own registries, so that a document it refuses is
 * one it can name to its author with why.
 */
export async function readLibraryTexts(
  registries: CoreRegistries,
  projectPath: string,
  assets: readonly AssetEntry[],
): Promise<LibraryTexts> {
  const read = await Promise.all(
    registries.assetKinds.values().map(async ({ id }) => [id, await documentTexts(registries, projectPath, id, assets)] as const),
  );
  return Object.fromEntries(
    read
      .filter(([, texts]) => texts.size > 0)
      .map(([kind, texts]) => [kind, Object.fromEntries([...texts].map(([id, { text }]) => [id, text]))]),
  );
}

/** One kind's documents, read in this process, with the files it refused and why. */
export interface ReadLibrary extends HeldDocuments {
  readonly refused: ReadonlyMap<AssetId, RefusedFile>;
}

/**
 * The documents of every library kind, decoded, by kind then by asset id: for a
 * reader in this process — the build. One that does not decode — of another
 * format, which nothing converts, or with a field this build cannot read — is
 * left out and must not cost the others: what links it plays its own values, and
 * a prefab's instances are empty and say so.
 */
export async function readLibraries(
  registries: CoreRegistries,
  projectPath: string,
  assets: readonly AssetEntry[],
): Promise<ReadonlyMap<AssetKind, ReadLibrary>> {
  const libraries = new Map<AssetKind, ReadLibrary>();
  await Promise.all(
    registries.assetKinds.values().map(async (kind) => {
      if (kind.library === undefined) return;
      const documents = new Map<AssetId, unknown>();
      const refused = new Map<AssetId, RefusedFile>();
      libraries.set(kind.id, { format: kind.library, documents, refused });
      for (const [id, { path, text }] of await documentTexts(registries, projectPath, kind.id, assets)) {
        const decoded = readDocument(registries, kind, text, id);
        if (decoded.ok) documents.set(id, decoded.value);
        else refused.set(id, { path, diagnostics: decoded.diagnostics });
      }
    }),
  );
  return libraries;
}

/**
 * A window's document read as a file of its kind, with this process's
 * registries, and written back by its format: what reaches the disk is what a
 * reader will read, never the bytes a window chose. A document refused rejects
 * the call, naming each fault.
 */
function fileText(registries: CoreRegistries, kind: LibraryKind<unknown>, text: string, assetId: AssetId): string {
  const decoded = readDocument(registries, kind, text, assetId);
  if (!decoded.ok) throw new AssetError(formatDiagnostics(`${kind.label} could not be written:`, decoded.diagnostics));
  return writeDocument(registries, kind, decoded.value);
}

/**
 * Writes a new document of `kind` and its sidecar under `assetId`, the window's:
 * a prefab's own, which its document is read under, or the
 * one an undone creation had, which what the undo put back already names.
 *
 * In `folder`, `''` being Automatic as an import's is: the kind's own.
 */
export async function createDocument(
  registries: CoreRegistries,
  projectPath: string,
  kindId: string,
  name: string,
  text: string,
  assetId: AssetId,
  folder = '',
): Promise<AssetChange> {
  const { kind, suffix } = libraryOf(registries, kindId);
  const content = fileText(registries, kind, text, assetId);
  const info = assetKindInfo(registries).get(kind.id);
  if (info === undefined) throw new AssetError(`No importer files a ${kind.label.toLowerCase()}.`);
  const landed = folder === '' ? info.directory : folder;
  const directory = posix.join(ASSETS_DIR, landed);
  await mkdir(resolveInside(projectPath, directory), { recursive: true });

  const safe = safeFileName(name) || kind.label;
  const fileName = await uniqueFileName(projectPath, directory, `${safe}${suffix}`, suffix);
  const path = posix.join(directory, fileName);
  const file = resolveInside(projectPath, path);
  await writeFile(file, content, 'utf8');

  // The sidecar carries the id every scene will reference, so it is written
  // here rather than left to the next scan to invent.
  const meta = newAssetMeta(registries, kind.id, assetId, await hashFile(file), defaultSettings(registries, kind.id, fileName));
  await writeAssetMeta(file, meta);
  return { ...emptyAssetChange(), addedFolders: foldersTo(landed), read: [path] };
}

/**
 * Overwrites a document of `kind` in place, under its sidecar's id. Refused
 * when the file is none of the kind's documents: a window naming a texture
 * here would otherwise write a material over it.
 */
export async function saveDocument(
  registries: CoreRegistries,
  projectPath: string,
  kindId: string,
  assetPath: string,
  text: string,
): Promise<AssetChange> {
  const { kind, suffix } = libraryOf(registries, kindId);
  const file = resolveInside(projectPath, assetPath);
  const meta = await readAssetMeta(registries, file);
  if (meta?.kind !== kind.id || !file.endsWith(suffix)) {
    throw new AssetError(`${assetPath} is not a ${kind.label.toLowerCase()} asset.`);
  }
  await writeFile(file, fileText(registries, kind, text, meta.id), 'utf8');
  // The hash names the content, so leaving it stale would make a later
  // duplicate check compare against a file that no longer exists.
  await writeAssetMeta(file, { ...meta, hash: await hashFile(file) });
  return { ...emptyAssetChange(), read: [assetPath] };
}
