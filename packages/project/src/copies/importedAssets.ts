import { mkdir, stat } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { ENGINE_VERSION, importedAssetPath, isRecord, type AssetMeta } from '@three-studio/core';
import { atomicWrite } from '../atomicWrite';
import { imageSize, type ImageSize } from '../images/textureProcessing';
import type { ProjectRegistries } from '../kinds/kindBackend';
import { FileIndex, sameStamp, stampOf, type Stamp } from '../projectIndex';

/*
 * The scaled copy an asset is loaded through, built once and kept in the
 * project's cache.
 *
 * This is what Unity's `Library/` and Unreal's DDC are: the source file stays
 * exactly as the author left it, and nothing at run time ever opens it. What
 * gets loaded is a derived artifact, keyed by the source, by the settings that
 * produced it and by the version of the code that produced it, in a directory
 * that can be deleted at any moment.
 *
 * Asked for as an asset is read rather than at the end of the import dialog,
 * which is one place instead of three: it then also covers assets that were
 * imported before this existed, a cache the author deleted, and a Max Size
 * changed after the fact. Deciding which copy an asset needs is one thing here
 * and making it another: the first is a header and a `stat`, the second can
 * take seconds, and nothing that writes in `assets/` should wait for it.
 */

/** A project's asset, as its reading holds it when it asks for its copy. */
export interface ImportSource {
  readonly projectPath: string;
  readonly meta: AssetMeta;
  /** The asset's file, relative to the project. */
  readonly path: string;
  /** That file's stamp, as the reading took it. */
  readonly stamp: Stamp;
}

/**
 * The size of every image of the project, by its path, as last read from its
 * header: what says whether a texture needs a copy at all.
 *
 * The file's weight used to say it, and could not: an 8192-square image of flat
 * colour is a few hundred kilobytes, and went to the GPU whole whatever its Max
 * size. Read once per file, so that a scan of a project already scanned opens
 * no image.
 */
export function openImageSizes(projectPath: string): Promise<FileIndex> {
  return FileIndex.open(projectPath, 'images.index.json', `${ENGINE_VERSION}:image-size`);
}

/** A copy an asset needs and does not have yet. */
export interface MissingCopy {
  /**
   * Where it goes, relative to the project. The name carries the file's content
   * and the settings that ask for it, so it can be made at any time after.
   */
  readonly target: string;
  readonly source: ImportSource;
  /** Its bytes, from the source's file; `null` when that is already as good. */
  readonly make: (file: string) => Promise<Uint8Array | null>;
}

/** What an asset is loaded through. */
export interface ImportedCopy {
  /** Its copy, relative to the project; `null` for its source. */
  readonly path: string | null;
  /** The copy it should be loaded through, once it is made. */
  readonly missing: MissingCopy | null;
}

/**
 * "Load the source", which covers every case where that is the right answer: a
 * kind with no copy, an image already under its cap, a format that cannot be
 * written back, a model too small to be worth opening or whose container cannot
 * be rebuilt safely. The caller does the same thing in all of them.
 */
const SOURCE: ImportedCopy = { path: null, missing: null };

/**
 * Marks "the source is already fine", so the next scan does not open it again.
 *
 * Without it, a model with nothing to make smaller is read, parsed and thrown
 * away each time the project opens — which is the cost this whole file exists to
 * remove, paid for ever instead of once. Keyed by the same name, so it is
 * invalidated by the same things — the pipeline version among them, which is
 * what lets a file that had nothing to do last time be looked at again once the
 * code has learnt something new.
 */
const NOTHING_TO_DO = '.none';

/**
 * Which copy an asset should be loaded through, as its kind's part says, and
 * whether it is there, still to make, or never to be, when a pass before found
 * nothing to change.
 *
 * Never throws, nor does `makeCopy`. A scan that failed because one asset was
 * awkward would be a project that will not open; the source still loads.
 */
export async function importedCopy(registries: ProjectRegistries, source: ImportSource, sizes: FileIndex): Promise<ImportedCopy> {
  const { projectPath, meta, path, stamp } = source;
  const copy = registries.assetKindBackends.get(meta.kind)?.copy;
  if (copy === undefined) return SOURCE;
  try {
    const file = join(projectPath, path);
    const variant = await copy.variant(
      { file, sizeBytes: stamp.size, imageSize: () => imageSizeOf(file, source, sizes) },
      meta.settings,
    );
    if (variant === null) return SOURCE;

    const target = importedAssetPath(meta.id, meta.hash, variant, extname(path).toLowerCase());
    const absolute = join(projectPath, target);
    if (await exists(absolute)) return { path: target, missing: null };
    if (await exists(absolute + NOTHING_TO_DO)) return SOURCE;
    return { path: null, missing: { target, source, make: (from) => copy.make(from, meta.settings) } };
  } catch (cause) {
    sayUnmade(source, cause);
    return SOURCE;
  }
}

/** Makes a copy, and answers its path; `null` for "load the source", when there was nothing to change or it could not be made. */
export async function makeCopy({ target, source, make }: MissingCopy): Promise<string | null> {
  const absolute = join(source.projectPath, target);
  const file = join(source.projectPath, source.path);
  try {
    // Made already, for the place its asset has since been moved from.
    if (await exists(absolute)) return target;

    const made = await make(file);
    // Replaced since it was read, the file is not the one the copy's name says:
    // its bytes would be kept under the old one's hash, and drawn for it if it
    // ever came back. The next look finds it changed, and asks for its copy anew.
    if (!sameStamp(await stampOf(file), source.stamp)) return null;
    await mkdir(dirname(absolute), { recursive: true });
    await atomicWrite(made === null ? absolute + NOTHING_TO_DO : absolute, made ?? '');
    return made === null ? null : target;
  } catch (cause) {
    sayUnmade(source, cause);
    return null;
  }
}

function sayUnmade({ meta, path }: ImportSource, cause: unknown): void {
  console.warn(`[assets] the "${meta.kind}" kind made no copy of ${path}, which is loaded as it is:`, cause);
}

/** An image's size, from the index or its header. A file that is no image is remembered like the others, as 0 by 0. */
async function imageSizeOf(file: string, { path, stamp }: ImportSource, sizes: FileIndex): Promise<ImageSize | null> {
  const known = sizes.reuse(path, stamp);
  if (isRecord(known) && typeof known['w'] === 'number' && typeof known['h'] === 'number') {
    return known['w'] === 0 ? null : { width: known['w'], height: known['h'] };
  }
  const size = await imageSize(file);
  sizes.put(path, stamp, { w: size?.width ?? 0, h: size?.height ?? 0 });
  return size;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}
