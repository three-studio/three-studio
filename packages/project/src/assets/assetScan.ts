import { link, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, posix } from 'node:path';
import {
  ASSETS_DIR,
  ASSET_META_SUFFIX,
  ASSET_META_VERSION,
  ENGINE_VERSION,
  assertDefined,
  assetKindForFile,
  assetDisplayName,
  createAssetId,
  createId,
  decodeAssetMeta,
  decodeJson,
  defaultSettings,
  formatDiagnostics,
  importerForFile,
  isRecord,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type TextReader,
  type AssetMeta,
  type AssetSettings,
  type CoreRegistries,
  type Decoded,
  type RefusedFile,
  type SidecarRead,
} from '@three-studio/core';
import { emptyAssetChange, type AssetChange } from './assetChange';
import { atomicWrite } from '../atomicWrite';
import { importedCopy, openImageSizes, type MissingCopy } from '../copies/importedAssets';
import type { ProjectRegistries } from '../kinds/kindBackend';
import { isNotFound, resolveInside } from '../paths';
import { FileIndex, sameStamp, stampOf, type Stamp } from '../projectIndex';
import { AssetError, foldersTo, hashFile, toPosix } from './assetFiles';

/*
 * What is in `assets/`, and what each file says about itself.
 *
 * The walk, the sidecars it reads and writes, what a file's bytes say that its
 * name cannot, asked of its kind's part, and the reader that lets `core`'s
 * importers follow a `.gltf` into its buffers without knowing Node exists. What
 * is held of it between two walks, and who may write while one runs, is the
 * asset index's (`assetIndex`).
 */

/** What `assets/` is read with: the host's registries, and what was read of its files before. */
export interface AssetReader {
  readonly registries: ProjectRegistries;
  readonly projectPath: string;
  /**
   * Each sidecar's JSON as read, with the stamp its asset's file had (`SidecarNote`),
   * by that file's path. Decoded at every use, with the registries above: a kind
   * registered or gone since, or moved to another version, is judged afresh with
   * no index to throw away.
   */
  readonly sidecars: FileIndex;
  readonly sizes: FileIndex;
}

export async function openAssetReader(registries: ProjectRegistries, projectPath: string): Promise<AssetReader> {
  const [sidecars, sizes] = await Promise.all([
    FileIndex.open(projectPath, 'assets.index.json', `${ENGINE_VERSION}:sidecar-beside-file`),
    openImageSizes(projectPath),
  ]);
  return { registries, projectPath, sidecars, sizes };
}

/** What `AssetReader.sidecars` keeps of an asset: its sidecar's JSON, and the file whose hash it says. */
interface SidecarNote {
  readonly meta: unknown;
  readonly file: Stamp;
}

/** A note as the index gives it back; `null` for none, and for a value of another shape: a sidecar never read. */
function noteOf(value: unknown): SidecarNote | null {
  if (!isRecord(value) || !isRecord(value['file'])) return null;
  const { mtimeMs, size } = value['file'];
  return typeof mtimeMs === 'number' && typeof size === 'number' ? { meta: value['meta'], file: { mtimeMs, size } } : null;
}

/** A file of `assets/` an importer claims, as it stands on disk. */
export interface AssetFile {
  /** Relative to the project, with forward slashes, as the manifest names it. */
  readonly path: string;
  readonly kind: AssetKind;
  readonly stamp: Stamp;
  /** Its sidecar's stamp; `null` when it has none yet. */
  readonly sidecar: Stamp | null;
}

/**
 * The asset file at a path; `null` for one no importer claims, and for one that
 * is not there: a link to nothing, or a file gone since its folder was listed.
 *
 * What a file is — whether it is an asset, of which kind, under which name — is
 * the registered importers' answer, asked of the registries.
 */
export async function assetFileAt({ registries, projectPath }: AssetReader, path: string): Promise<AssetFile | null> {
  const kind = assetKindForFile(registries, posix.basename(path));
  if (kind === undefined) return null;
  const file = join(projectPath, path);
  const [stamp, sidecar] = await Promise.all([stampOf(file), stampOf(`${file}${ASSET_META_SUFFIX}`)]);
  return stamp === null ? null : { path, kind, stamp, sidecar };
}

/** What a walk of `assets/` found: the files an importer claims, in the order of their folders, and every folder. */
export interface AssetTree {
  readonly files: readonly AssetFile[];
  readonly folders: readonly string[];
}

/**
 * Walks `assets/`, and opens none of its files.
 *
 * Walking rather than trusting a stored list is what makes the editor tolerant
 * of the file system: a model moved in Finder keeps its id, a file copied in by
 * hand is adopted, and a deleted file simply stops appearing.
 *
 * A sidecar whose file is gone is deleted: it would resurrect a stale id if a
 * different file were later given the same name. One whose file is there stays,
 * whoever reads it: a kind this build lacks is not a file gone. So nothing else
 * may be moving files while this runs, or a sidecar whose file is on its way
 * would go, its id with it — which is what the index's queue is for.
 */
export async function walkAssets(reader: AssetReader): Promise<AssetTree> {
  const { projectPath } = reader;
  const files: AssetFile[] = [];
  const folders: string[] = [];
  /** Every name found but the sidecars': what a sidecar is kept for. */
  const named = new Set<string>();
  const sidecars: string[] = [];

  const walk = async (folder: string): Promise<void> => {
    const inside = posix.join(ASSETS_DIR, folder);
    let entries;
    try {
      entries = await readdir(join(projectPath, inside), { withFileTypes: true });
    } catch {
      return; // The project may predate the assets tree.
    }

    // A folder's files together: two stats each, the asset's, whose size and
    // time its entry carries, and the sidecar's, which says whether what was
    // read of it still stands. One after another, three thousand took twice as
    // long.
    const found = await Promise.all(
      entries.map((entry) =>
        entry.isDirectory() || entry.name.endsWith(ASSET_META_SUFFIX) ? null : assetFileAt(reader, posix.join(inside, entry.name)),
      ),
    );
    for (const [at, entry] of entries.entries()) {
      const path = posix.join(inside, entry.name);
      if (entry.isDirectory()) {
        const child = posix.join(folder, entry.name);
        folders.push(child);
        await walk(child);
      } else if (entry.name.endsWith(ASSET_META_SUFFIX)) {
        sidecars.push(path);
      } else {
        named.add(path);
        const file = found[at];
        if (file) files.push(file);
      }
    }
  };
  await walk('');

  for (const sidecar of sidecars) {
    if (!named.has(sidecar.slice(0, -ASSET_META_SUFFIX.length))) await rm(join(projectPath, sidecar), { force: true });
  }
  return { files, folders: folders.sort() };
}

/** What a file and its sidecar say: an asset, with the copy it still lacks, or a sidecar this build refuses. */
export type AssetReading =
  | {
      readonly kind: 'asset';
      /** Its `importedPath` is `null` while `missing` is not. */
      readonly entry: AssetEntry;
      /** The stamp of the sidecar it was read from. */
      readonly sidecar: Stamp | null;
      /** The copy its settings ask for, when it is not made yet. */
      readonly missing: MissingCopy | null;
    }
  | { readonly kind: 'refused'; readonly file: RefusedFile };

/**
 * Reads one asset from its sidecar and its file; `null` for one that is none.
 *
 * A file with no sidecar is adopted: its sidecar is written once, claimed. A
 * sidecar that does not decode — another version, another kind version, a
 * field its kind refuses — is refused with why, and is never written over:
 * nothing converts it, and the next look finds it as it was. A file of a kind
 * no part registers is no asset of this build's, and is left with its sidecar,
 * both untouched, so that a module removed and added back finds its assets
 * where it left them.
 *
 * A file whose time or size moved since its sidecar was read, the sidecar saying
 * the same hash, was changed outside the editor: it is hashed again, and its
 * sidecar says so, which gives its copy another name. The hash is compared, not
 * the sidecar's own stamp, because the editor writes one too: settings applied
 * to a file repainted a moment before would vouch for a hash nobody took. A
 * sidecar never read here is believed about its file: a clone writes both, and
 * hashing them would read the whole project.
 */
export async function readAsset(reader: AssetReader, file: AssetFile): Promise<AssetReading | null> {
  try {
    return await readingOf(reader, file);
  } catch (cause) {
    if (isNotFound(cause)) return null; // Gone since its folder was listed.
    throw cause;
  }
}

async function readingOf(reader: AssetReader, file: AssetFile): Promise<AssetReading | null> {
  const { registries, projectPath, sidecars, sizes } = reader;
  const { path, kind, stamp } = file;
  const full = join(projectPath, path);
  const metaFile = `${full}${ASSET_META_SUFFIX}`;

  const noted = noteOf(sidecars.last(path));
  const standing = noted !== null && file.sidecar !== null && sidecars.reuse(path, file.sidecar) !== undefined;
  let json = standing ? { ok: true as const, value: noted.meta } : await readSidecarJson(full);
  json ??= { ok: true, value: await adopt(registries, full, kind) };
  // Taken before the sidecar was read, so that one written meanwhile is read
  // again at the next look; an adopted one has no stamp until it is there.
  let sidecar = file.sidecar ?? (await stampOf(metaFile));
  const note = (value: unknown, beside: Stamp): void => {
    if (sidecar !== null) sidecars.put(path, sidecar, { meta: value, file: beside } satisfies SidecarNote);
  };

  const read = json.ok ? decodeAssetMeta(registries, json.value) : json;
  if (!read.ok || !read.value.known) {
    // Left as found, a file changed beside it included: that is still to be
    // seen by the build that reads the sidecar.
    if (json.ok && !standing) note(json.value, noted?.file ?? stamp);
    return read.ok ? null : { kind: 'refused', file: { path: `${path}${ASSET_META_SUFFIX}`, diagnostics: read.diagnostics } };
  }

  let { meta } = read.value;
  const moved = noted !== null && !sameStamp(noted.file, stamp);
  if (moved && isRecord(noted.meta) && noted.meta['hash'] === meta.hash) {
    const hash = await hashFile(full);
    if (hash !== meta.hash) {
      meta = { ...meta, hash, settings: await settledSettings(registries, full, meta.settings) };
      await writeAssetMeta(full, meta);
      sidecar = await stampOf(metaFile);
      json = { ok: true, value: meta };
    }
  }
  if (json.ok && (moved || !standing)) note(json.value, stamp);

  const copy = await importedCopy(registries, { projectPath, meta, path, stamp }, sizes);
  const entry: AssetEntry = {
    id: meta.id,
    name: assetDisplayName(registries, posix.basename(path)),
    kind: meta.kind,
    path,
    folder: folderUnderAssets(path),
    sizeBytes: stamp.size,
    modifiedAt: stamp.mtimeMs,
    importedAt: meta.importedAt,
    hash: meta.hash,
    settings: meta.settings,
    importedPath: copy.path,
  };
  return { kind: 'asset', entry, sidecar, missing: copy.missing };
}

/**
 * An asset's sidecar as JSON; `null` when it has none. Text that is no JSON is
 * refused as any other fault is.
 */
async function readSidecarJson(assetFile: string): Promise<Decoded<unknown> | null> {
  let text: string;
  try {
    text = await readFile(`${assetFile}${ASSET_META_SUFFIX}`, 'utf8');
  } catch {
    return null;
  }
  return decodeJson(text);
}

/** An asset's sidecar, read and decoded by its kind; `null` when it has none. */
async function readSidecar(registries: CoreRegistries, assetFile: string): Promise<Decoded<SidecarRead> | null> {
  const json = await readSidecarJson(assetFile);
  return json === null ? null : json.ok ? decodeAssetMeta(registries, json.value) : json;
}

/** An asset's sidecar when it decodes as a kind this build defines; `null` for none, a refused one, or another kind's. */
export async function readAssetMeta(registries: CoreRegistries, assetFile: string): Promise<AssetMeta | null> {
  const read = await readSidecar(registries, assetFile);
  return read?.ok && read.value.known ? read.value.meta : null;
}

/** A sidecar written now, at this build's version of its envelope and of its kind. */
export function newAssetMeta(
  registries: CoreRegistries,
  kind: AssetKind,
  id: AssetId,
  hash: string,
  settings: AssetSettings,
): AssetMeta {
  const { version } = assertDefined(registries.assetKinds.get(kind), `the "${kind}" asset kind`);
  return { version: ASSET_META_VERSION, id, kind, kindVersion: version, importedAt: Date.now(), hash, settings };
}

/**
 * Writes a sidecar so that no reader can ever see half of one.
 *
 * This is the write `atomicWrite` was written for, and the argument for it is
 * there: a half-written sidecar is not a crash, it is an asset re-adopted under
 * a new id and a scene that now references nothing.
 */
export async function writeAssetMeta(assetFile: string, meta: AssetMeta): Promise<void> {
  await atomicWrite(`${assetFile}${ASSET_META_SUFFIX}`, JSON.stringify(meta, null, 2));
}

/** True for the "it was already there" failure, and only that one. */
function isAlreadyExists(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST'
  );
}

/**
 * Writes the first sidecar a file has ever had, and loses gracefully.
 *
 * `link` refuses rather than replaces, which is what makes this a claim instead
 * of a write: two processes reading one project of hand-dropped files each mint
 * an id, exactly one lands, and the loser adopts the winner's. Without
 * that they hand back different ids for the same file — and the id is what
 * every scene in the project references, so the two disagree about what the
 * project even contains.
 *
 * The content is complete before it is linked, so a third reader arriving
 * mid-write sees no file rather than half of one.
 *
 * Not `atomicWrite`, and it cannot be: that ends in a `rename`, which replaces
 * whatever is there. Replacing is the one thing this must not do.
 *
 * @returns What is on disk afterwards, which may be someone else's.
 */
async function claimAssetMeta(registries: CoreRegistries, assetFile: string, meta: AssetMeta): Promise<AssetMeta> {
  const target = `${assetFile}${ASSET_META_SUFFIX}`;
  const staging = `${target}.${createId()}.tmp`;
  try {
    await writeFile(staging, JSON.stringify(meta, null, 2), 'utf8');
    await link(staging, target);
    return meta;
  } catch (cause) {
    if (isAlreadyExists(cause)) return (await readAssetMeta(registries, assetFile)) ?? meta;
    // Hard links are not available on every volume — exFAT and some network
    // mounts refuse them. Losing the race is far less likely than losing the
    // asset, so fall back to the plain write rather than leave the file with no
    // sidecar at all.
    await writeAssetMeta(assetFile, meta);
    return meta;
  } finally {
    await rm(staging, { force: true });
  }
}

/**
 * An asset's settings with what only its file's bytes say, which its kind's part
 * answers: where a sidecar is about to be written beside them. A part that
 * throws leaves the settings as they were, and the file is an asset all the same.
 */
export async function settledSettings(registries: ProjectRegistries, file: string, settings: AssetSettings): Promise<AssetSettings> {
  try {
    return (await registries.assetKindBackends.get(settings.kind)?.settle?.(file, settings)) ?? settings;
  } catch (cause) {
    console.warn(`[assets] the "${settings.kind}" kind could not say what is in ${file}:`, cause);
    return settings;
  }
}

/**
 * Adopts a file that has no sidecar yet — the "dropped in by hand" case.
 *
 * Claimed, because the id is newly minted and two processes would mint two.
 */
async function adopt(registries: ProjectRegistries, assetFile: string, kind: AssetKind): Promise<AssetMeta> {
  const hash = await hashFile(assetFile);
  const settings = await settledSettings(registries, assetFile, defaultSettings(registries, kind, basename(assetFile)));
  return claimAssetMeta(registries, assetFile, newAssetMeta(registries, kind, createAssetId(), hash, settings));
}

/**
 * Writes an asset's new settings to its sidecar, decoded by the **sidecar's**
 * kind, never the payload's: a renderer that could choose the kind could have a
 * `.png` read as a model, and the next load would build a mesh out of an image.
 * Settings that kind refuses are refused, named, and nothing is written.
 *
 * The copy for the old ones stays in the cache folder, which is deletable as a
 * whole; the one for these is made as the asset is read back.
 */
export async function applyAssetSettings(
  registries: CoreRegistries,
  projectPath: string,
  assetPath: string,
  settings: unknown,
): Promise<AssetChange> {
  const assetFile = resolveInside(projectPath, assetPath);
  const meta = await readAssetMeta(registries, assetFile);
  if (!meta) throw new AssetError(`No metadata for ${assetPath}.`);
  const kind = assertDefined(registries.assetKinds.get(meta.kind), `the "${meta.kind}" asset kind`);
  const decoded = kind.decode(settings, ['settings']);
  if (!decoded.ok) throw new AssetError(formatDiagnostics(`The settings for ${assetPath} were refused:`, decoded.diagnostics));
  await writeAssetMeta(assetFile, { ...meta, settings: decoded.value });
  return { ...emptyAssetChange(), read: [assetPath] };
}

/**
 * Reads a file relative to the one being imported.
 *
 * The `fs` half of `TextReader`, which is what lets an importer in `core` — a
 * package that must not know `node` exists — follow a `.gltf` into its buffers
 * or an `.obj` into its material library. Refuses to climb out of the source's
 * own folder, since a reference is data and this reads whatever it says.
 */
function readerBeside(source: string): TextReader {
  const root = dirname(source);
  return async (relativePath) => {
    try {
      const target = resolveInside(root, toPosix(relativePath));
      return await readFile(target, 'utf8');
    } catch {
      // Absent, unreadable, or pointing outside: not an error. A model naming a
      // texture that was never shipped still imports, and the loader is what
      // produces the message the author can act on.
      return null;
    }
  };
}

/**
 * The files a model needs beside it.
 *
 * `.glb` and `.fbx` carry everything inside them; `.gltf` and `.obj` do not,
 * and importing one on its own copies a file that then cannot find its own
 * geometry. Which references exist and how to read them belongs to the format,
 * so the answer comes from its importer; this only supplies the filesystem.
 *
 * Paths come back relative to the model, so a `textures/wood.png` reference
 * lands in a `textures/` folder next to it and resolves exactly as it did.
 */
export async function companionsOf(registries: CoreRegistries, source: string): Promise<string[]> {
  const fileName = basename(source);
  const importer = importerForFile(registries, fileName);
  if (importer === undefined) return [];
  return [...(await importer.companions(fileName, readerBeside(source)))];
}

/**
 * Which of these assets name one of the files at `paths` inside them, by id: a
 * glTF and an OBJ draw the images beside them, and nothing of their own file
 * says that one was repainted.
 *
 * Asked of those at or above a file's folder alone, which is where whoever
 * names it is: a reference never leaves its model's folder.
 */
export async function assetsNaming(
  { registries, projectPath }: AssetReader,
  paths: readonly string[],
  assets: readonly AssetEntry[],
): Promise<AssetId[]> {
  const named = new Set(paths);
  const folders = new Set(paths.flatMap((path) => ['', ...foldersTo(folderUnderAssets(path))]));
  const naming: AssetId[] = [];
  for (const { id, path, folder } of assets) {
    if (!folders.has(folder)) continue;
    const companions = await companionsOf(registries, join(projectPath, path));
    if (companions.some((companion) => named.has(posix.join(posix.dirname(path), toPosix(companion))))) naming.push(id);
  }
  return naming;
}

/** The folder a file is in, under `assets/`: its entry's `folder`. */
const folderUnderAssets = (path: string): string => posix.relative(ASSETS_DIR, posix.dirname(path));
