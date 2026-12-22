import { readFile, mkdir, stat } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import {
  ENGINE_VERSION,
  importedAssetPath,
  isRecord,
  type AssetMeta,
  type ModelSettings,
  type TextureSettings,
} from '@three-studio/core';
import { atomicWrite } from '../atomicWrite';
import { FileIndex } from '../projectIndex';
import { readGlb, rewriteGlb, writeGlb } from './glb';
import { encodeGeometry, geometryEncoderReady } from './meshopt';
import { imageFormatOf, imageSize, processTexture, scaledSize, type ImageSize } from '../images/textureProcessing';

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
  readonly stamp: { readonly mtimeMs: number; readonly size: number };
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
  /** Its bytes from the source's; `null` when there is nothing to change. */
  readonly build: (bytes: Buffer) => Promise<Buffer | null>;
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
 * kind with no cap, an image already under it, a format that cannot be written
 * back, a model too small to be worth opening or whose container cannot be
 * rebuilt safely. The caller does the same thing in all of them.
 */
const SOURCE: ImportedCopy = { path: null, missing: null };

/**
 * Which copy an asset should be loaded through, and whether it is there.
 *
 * Never throws, nor does `makeCopy`. A scan that failed because one asset was
 * awkward would be a project that will not open; the source still loads.
 */
export async function importedCopy(source: ImportSource, sizes: FileIndex): Promise<ImportedCopy> {
  try {
    switch (source.meta.settings.kind) {
      case 'texture':
        return await textureCopy(source, source.meta.settings, sizes);
      case 'model':
        return await modelCopy(source, source.meta.settings);
      default:
        return SOURCE;
    }
  } catch (cause) {
    sayUnmade(source, cause);
    return SOURCE;
  }
}

/** Makes a copy, and answers its path; `null` for "load the source", when there was nothing to change or it could not be made. */
export async function makeCopy({ target, source, build }: MissingCopy): Promise<string | null> {
  const absolute = join(source.projectPath, target);
  try {
    // Made already, for the place its asset has since been moved from.
    if (await exists(absolute)) return target;

    const built = await build(await readFile(join(source.projectPath, source.path)));
    await mkdir(dirname(absolute), { recursive: true });
    await atomicWrite(built === null ? absolute + NOTHING_TO_DO : absolute, built ?? '');
    return built === null ? null : target;
  } catch (cause) {
    sayUnmade(source, cause);
    return null;
  }
}

function sayUnmade({ path }: ImportSource, cause: unknown): void {
  console.warn(`[assets] could not build a scaled copy of ${path}:`, cause);
}

/**
 * A texture's copy, asked for only when the image is larger than its cap: under
 * it, nothing is looked for in the cache and nothing is left there.
 *
 * An Ultra HDR image has none, whatever its size. It is a photograph and a map
 * of what the photograph lost; encoding it again keeps the photograph alone,
 * and the loader its encoding names then refuses the file.
 */
async function textureCopy(
  source: ImportSource,
  { maxSize, encoding }: TextureSettings,
  sizes: FileIndex,
): Promise<ImportedCopy> {
  const format = imageFormatOf(source.path);
  if (format === null || encoding === 'ultrahdr') return SOURCE;
  const { width, height } = await sizeOf(source, sizes);
  if (scaledSize(width, height, maxSize) === null) return SOURCE;
  return copyOf(source, `${maxSize}`, (bytes) => processTexture(bytes, format, maxSize));
}

/** The image's size, from the index or its header. A file that is no image has none: 0 by 0, remembered like the others. */
async function sizeOf({ projectPath, path, stamp }: ImportSource, sizes: FileIndex): Promise<ImageSize> {
  const known = sizes.reuse(path, stamp);
  if (isRecord(known) && typeof known['w'] === 'number' && typeof known['h'] === 'number') {
    return { width: known['w'], height: known['h'] };
  }
  const size = (await imageSize(join(projectPath, path))) ?? { width: 0, height: 0 };
  sizes.put(path, stamp, { w: size.width, h: size.height });
  return size;
}

/**
 * Models small enough that opening them cannot be worth it.
 *
 * Deciding properly means parsing the whole container, and doing that to every
 * model of a project on every scan is not a trade worth making.
 */
const WORTH_OPENING_BYTES = 2 * 1024 * 1024;

/**
 * A model's copy: the images it carries under their cap, its geometry made
 * smaller where the loss has been measured, if the author allows it.
 */
async function modelCopy(
  source: ImportSource,
  { maxTextureSize, compressGeometry }: ModelSettings,
): Promise<ImportedCopy> {
  if (source.stamp.size < WORTH_OPENING_BYTES) return SOURCE;
  return copyOf(source, compressGeometry ? `${maxTextureSize}-c` : `${maxTextureSize}`, async (bytes) => {
    // The encoder carries a WASM module it compiles once. Awaited here because
    // `rewriteGlb` takes its encoder as it takes its image scaler, ready to run.
    if (compressGeometry) await geometryEncoderReady();
    return rebuildModel(bytes, maxTextureSize, compressGeometry);
  });
}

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

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * The copy of an asset built with these answers: there, still to make, or never
 * to be, when a pass before found nothing to change.
 *
 * `variant` is the part of its name that says which answers produced it.
 * Spelled out rather than hashed, so a cache directory can be read by eye: the
 * question "why is this file here twice" is answered by looking at it.
 */
async function copyOf(source: ImportSource, variant: string, build: MissingCopy['build']): Promise<ImportedCopy> {
  const { projectPath, meta, path } = source;
  const target = importedAssetPath(meta.id, meta.hash, variant, extname(path).toLowerCase());
  const absolute = join(projectPath, target);

  if (await exists(absolute)) return { path: target, missing: null };
  if (await exists(absolute + NOTHING_TO_DO)) return SOURCE;
  return { path: null, missing: { target, source, build } };
}

/**
 * Only `.glb`, and the rest is deliberate rather than unfinished.
 *
 * A `.gltf` names its images as separate files, and each of those **is** a
 * texture asset with a sidecar and a `maxSize` of its own — so it is already
 * covered, by `textureCopy`. FBX and OBJ embed images in formats this cannot
 * take apart without a parser for each.
 *
 * Both of the author's answers reach the container: the cap governs the images
 * it carries, and the compression answer governs its geometry.
 */
async function rebuildModel(bytes: Buffer, cap: number, compressGeometry: boolean): Promise<Buffer | null> {
  const read = readGlb(bytes);
  if (read === null) return null;

  const rewritten = await rewriteGlb(read, {
    scaleImage: async (imageBytes, mimeType) => {
      const format = imageFormatOf(mimeType);
      return format === null ? null : processTexture(imageBytes, format, cap);
    },
    quantizeNormals: compressGeometry,
    quantizePositions: compressGeometry,
    quantizeTexCoords: compressGeometry,
    encodeGeometry: compressGeometry ? encodeGeometry : null,
  });
  return rewritten === null ? null : writeGlb(rewritten);
}
