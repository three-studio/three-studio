import { link, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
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
  emptyManifest,
  formatDiagnostics,
  importerForFile,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type TextReader,
  type AssetManifest,
  type AssetMeta,
  type AssetSettings,
  type CoreRegistries,
  type Decoded,
  type SidecarRead,
  type TextureEncoding,
} from '@three-studio/core';
import { atomicWrite } from '../atomicWrite';
import { resolveInside } from '../paths';
import { FileIndex, stampOf } from '../projectIndex';
import { AssetError, hashFile, toPosix } from './assetFiles';
import { ensureImported, openImageSizes } from '../copies/importedAssets';

/*
 * What is in `assets/`, and what each file says about itself.
 *
 * The walk, the sidecars it reads and writes, the content sniffing that
 * answers what a name cannot, and the reader that lets `core`'s importers
 * follow a `.gltf` into its buffers without knowing Node exists.
 */

/**
 * Rebuilds the asset list by walking `assets/`, reading the sidecars that have
 * moved since the last walk.
 *
 * Walking rather than trusting a stored list is what makes the editor tolerant
 * of the file system: a model moved in Finder keeps its id, a file copied in by
 * hand is adopted, and a deleted file simply stops appearing. The index below
 * does not weaken that — it is keyed on each sidecar's own mtime and size, so
 * it can only ever answer for a file that is still byte for byte the one it
 * read. What it saves is the open and the parse, which is nearly all of the
 * cost: 3000 assets took 284 ms before it and a small fraction of that after.
 *
 * A file with no sidecar is adopted: its sidecar is written once, claimed. A
 * sidecar that does not decode — another version, another kind version, a
 * field its kind refuses — leaves its asset out, joins `refused` with why, and
 * is never written over: nothing converts it, and the next scan finds it as it
 * was. A file of a kind no part registers is left out with its sidecar, both
 * untouched, so that a module removed and added back finds its assets where it
 * left them. A sidecar is deleted only when its file is gone.
 *
 * The index holds each sidecar's JSON as read, and the scan decodes it every
 * time, with the registries it is given: a kind registered or gone since, or
 * moved to another version, is judged afresh with no index to throw away.
 *
 * What a file is — whether it is an asset, of which kind, under which name — is
 * the registered importers' answer, asked of the registries it is given.
 */
export async function scanAssets(registries: CoreRegistries, projectPath: string): Promise<AssetManifest> {
  const assetsRoot = join(projectPath, ASSETS_DIR);
  const manifest = emptyManifest();
  const index = await FileIndex.open(projectPath, 'assets.index.json', `${ENGINE_VERSION}:sidecar-json`);
  const sizes = await openImageSizes(projectPath);

  /** Every file walked but the sidecars: what a sidecar is kept for. */
  const files = new Set<string>();
  const sidecarsFound: string[] = [];

  const walk = async (directory: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return; // The project may predate the assets tree.
    }

    for (const entry of entries) {
      const full = join(directory, entry.name);

      if (entry.isDirectory()) {
        manifest.folders.push(toPosix(relative(assetsRoot, full)));
        await walk(full);
        continue;
      }

      if (entry.name.endsWith(ASSET_META_SUFFIX)) {
        sidecarsFound.push(full);
        continue;
      }
      files.add(full);

      const kind = assetKindForFile(registries, entry.name);
      if (kind === undefined) continue;

      const metaFile = `${full}${ASSET_META_SUFFIX}`;
      const key = toPosix(relative(projectPath, full));

      // Two stats where there used to be a stat and a read: the asset's, whose
      // size and time the manifest carries anyway, and the sidecar's, which is
      // what says whether what was read last time still stands.
      const [info, stamp] = await Promise.all([stat(full), stampOf(metaFile)]);

      const cached = stamp === null ? undefined : index.reuse(key, stamp);
      let json = cached === undefined ? await readSidecarJson(full) : { ok: true as const, value: cached };
      if (json === null) json = { ok: true, value: await adopt(registries, full, kind) };
      if (cached === undefined && json.ok) {
        // Stamped after the fact rather than before: `adopt` may have just
        // written this file, and on a first scan of hand-dropped files it may
        // have adopted a sidecar another scan won the race to create. Either
        // way what is on disk now is what to remember.
        const written = await stampOf(metaFile);
        if (written) index.put(key, written, json.value);
      }

      const read = json.ok ? decodeAssetMeta(registries, json.value) : json;
      if (!read.ok) {
        manifest.refused.push({ path: toPosix(relative(projectPath, metaFile)), diagnostics: read.diagnostics });
        continue;
      }
      // Of a kind no part registers: left out, and left as found.
      if (!read.value.known) continue;
      const { meta } = read.value;

      manifest.assets.push(await entryOf(registries, projectPath, full, meta, info, sizes));
    }
  };

  await walk(assetsRoot);

  // A sidecar whose asset is gone is dead weight, and would resurrect a stale
  // id if a different file were later given the same name. One whose file is
  // there stays, whoever reads it: a kind this build lacks is not a file gone.
  for (const sidecar of sidecarsFound) {
    if (!files.has(sidecar.slice(0, -ASSET_META_SUFFIX.length))) await rm(sidecar, { force: true });
  }

  manifest.folders.sort();
  manifest.refused.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  await Promise.all([index.save(), sizes.save()]);
  return manifest;
}

/**
 * An asset's manifest entry, from its sidecar and its file's stat.
 *
 * Its scaled copy is built here, once, and a `stat` on every scan after that:
 * the scan is the only walk that already holds an asset's id, its hash and its
 * settings together, so doing it anywhere else would mean reading the sidecars
 * a second time. New settings make it here too (`applyAssetSettings`).
 */
async function entryOf(
  registries: CoreRegistries,
  projectPath: string,
  assetFile: string,
  meta: AssetMeta,
  info: { readonly size: number; readonly mtimeMs: number },
  sizes: FileIndex,
): Promise<AssetEntry> {
  const key = toPosix(relative(projectPath, assetFile));
  return {
    id: meta.id,
    name: assetDisplayName(registries, basename(assetFile)),
    kind: meta.kind,
    path: key,
    folder: toPosix(relative(join(projectPath, ASSETS_DIR), dirname(assetFile))),
    sizeBytes: info.size,
    modifiedAt: info.mtimeMs,
    importedAt: meta.importedAt,
    hash: meta.hash,
    settings: meta.settings,
    importedPath: await ensureImported({ projectPath, meta, path: key, stamp: info }, sizes),
  };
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
 * of a write: two scans running at once on a project of hand-dropped files each
 * mint an id, exactly one lands, and the loser adopts the winner's. Without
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
 * How many bytes of an image are read to identify it.
 *
 * JPEG puts its APP segments immediately after the start-of-image marker, so
 * everything looked for below is in the first few kilobytes of any file that
 * has it. A quarter of a megabyte is slack, not a budget.
 */
const SNIFF_BYTES = 256 * 1024;

/**
 * What says a JPEG is an Ultra HDR image and not a photograph.
 *
 * The current standard writes an ISO 21496-1 box in an APP2 segment; the format
 * as Android first shipped it writes an XMP block in APP1. `UltraHDRLoader`
 * requires one or the other and refuses the file without them, so these are
 * exactly the two questions worth asking.
 */
const ULTRAHDR_MARKERS = ['urn:iso:std:iso:ts:21496:-1', 'hdrgm:Version'];

/**
 * The encoding of an image, read from its bytes rather than from its name.
 *
 * Only JPEGs need this — every other format the editor accepts is named by its
 * extension, which `defaultSettings` already reads. Returns `null` for anything
 * it has no opinion on, so the caller keeps the guess it already had.
 *
 * Done where the sidecar is written and nowhere else. Doing it per scan would
 * be a quarter-megabyte read per image per refresh; doing it at load time would
 * be a second fetch of a file already being downloaded.
 */
async function sniffTextureEncoding(assetFile: string): Promise<TextureEncoding | null> {
  const lower = assetFile.toLowerCase();
  if (!lower.endsWith('.jpg') && !lower.endsWith('.jpeg')) return null;

  const head = Buffer.allocUnsafe(SNIFF_BYTES);
  let read = 0;
  let handle;
  try {
    handle = await open(assetFile, 'r');
    ({ bytesRead: read } = await handle.read(head, 0, SNIFF_BYTES, 0));
  } catch {
    return null;
  } finally {
    await handle?.close();
  }

  // `latin1` because these are byte strings inside a binary file, not text: it
  // maps every byte to one character, where `utf8` would fold invalid sequences
  // into replacement characters and could swallow a marker.
  const text = head.subarray(0, read).toString('latin1');
  return ULTRAHDR_MARKERS.some((marker) => text.includes(marker)) ? 'ultrahdr' : 'sdr';
}

/**
 * The settings for a file, with anything only its bytes can answer filled in.
 *
 * `defaultSettings` is synchronous and sees a name; this is the other half.
 */
export async function settingsFor(registries: CoreRegistries, assetFile: string, kind: AssetKind): Promise<AssetSettings> {
  const settings = defaultSettings(registries, kind, basename(assetFile));
  if (settings.kind !== 'texture') return settings;
  const encoding = await sniffTextureEncoding(assetFile);
  return encoding === null ? settings : { ...settings, encoding };
}

/**
 * Adopts a file that has no sidecar yet — the "dropped in by hand" case.
 *
 * Claimed, because the id is newly minted and two scans would mint two.
 */
async function adopt(registries: CoreRegistries, assetFile: string, kind: AssetKind): Promise<AssetMeta> {
  const meta = newAssetMeta(registries, kind, createAssetId(), await hashFile(assetFile), await settingsFor(registries, assetFile, kind));
  return claimAssetMeta(registries, assetFile, meta);
}

/**
 * Writes an asset's new settings to its sidecar, decoded by the **sidecar's**
 * kind, never the payload's: a renderer that could choose the kind could have a
 * `.png` read as a model, and the next load would build a mesh out of an image.
 * Settings that kind refuses are refused, named, and nothing is written.
 *
 * Answers the asset's entry, its scaled copy made for the new settings — a
 * model's re-compression takes as long as its import's. The copy for the old
 * ones stays in the cache folder, which is deletable as a whole.
 */
export async function applyAssetSettings(
  registries: CoreRegistries,
  projectPath: string,
  assetPath: string,
  settings: unknown,
): Promise<AssetEntry> {
  const assetFile = resolveInside(projectPath, assetPath);
  const meta = await readAssetMeta(registries, assetFile);
  if (!meta) throw new AssetError(`No metadata for ${assetPath}.`);
  const kind = assertDefined(registries.assetKinds.get(meta.kind), `the "${meta.kind}" asset kind`);
  const decoded = kind.decode(settings, ['settings']);
  if (!decoded.ok) throw new AssetError(formatDiagnostics(`The settings for ${assetPath} were refused:`, decoded.diagnostics));
  const applied = { ...meta, settings: decoded.value };
  await writeAssetMeta(assetFile, applied);
  // The sizes read and not written back: an index keeps what a pass asked it
  // for, and this one asks for a single image of the project's.
  return entryOf(registries, projectPath, assetFile, applied, await stat(assetFile), await openImageSizes(projectPath));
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
