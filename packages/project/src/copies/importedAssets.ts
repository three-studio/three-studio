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
 * Built during the scan rather than at the end of the import dialog, which is
 * one place instead of three: it then also covers assets that were imported
 * before this existed, a cache the author deleted, and a Max Size changed after
 * the fact. The scan pays for it once and every later scan is a `stat`.
 */

/** A project's asset, as the scan holds it when it asks for its copy. */
export interface ImportSource {
  readonly projectPath: string;
  readonly meta: AssetMeta;
  /** The asset's file, relative to the project. */
  readonly path: string;
  /** That file's stamp, as the scan just took it. */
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

/**
 * The path an asset should be loaded through, building the copy if it is not
 * there yet.
 *
 * `null` means "load the source", and it covers every case where that is the
 * right answer: a kind with no cap, an image already under it, a format that
 * cannot be written back, a model too small to be worth opening or whose
 * container cannot be rebuilt safely. The caller does the same thing in all of
 * them.
 *
 * Never throws. A scan that failed because one asset was awkward would be a
 * project that will not open.
 */
export async function ensureImported(source: ImportSource, sizes: FileIndex): Promise<string | null> {
  try {
    switch (source.meta.settings.kind) {
      case 'texture':
        return await textureCopy(source, source.meta.settings, sizes);
      case 'model':
        return await modelCopy(source, source.meta.settings);
      default:
        return null;
    }
  } catch (cause) {
    // Said and moved past. The source still loads, which is the whole reason
    // `null` is a legitimate answer here rather than a failure.
    console.warn(`[assets] could not build a scaled copy of ${source.path}:`, cause);
    return null;
  }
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
): Promise<string | null> {
  const format = imageFormatOf(source.path);
  if (format === null || encoding === 'ultrahdr') return null;
  const { width, height } = await sizeOf(source, sizes);
  if (scaledSize(width, height, maxSize) === null) return null;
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
): Promise<string | null> {
  if (source.stamp.size < WORTH_OPENING_BYTES) return null;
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
 * away on every single scan — which is the cost this whole file exists to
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
 * The copy of an asset built with these answers, made if it is not there yet;
 * `null` when `build` finds nothing to change.
 *
 * `variant` is the part of its name that says which answers produced it.
 * Spelled out rather than hashed, so a cache directory can be read by eye: the
 * question "why is this file here twice" is answered by looking at it.
 */
async function copyOf(
  { projectPath, meta, path }: ImportSource,
  variant: string,
  build: (bytes: Buffer) => Promise<Buffer | null>,
): Promise<string | null> {
  const target = importedAssetPath(meta.id, meta.hash, variant, extname(path).toLowerCase());
  const absolute = join(projectPath, target);

  if (await exists(absolute)) return target;
  if (await exists(absolute + NOTHING_TO_DO)) return null;

  const built = await build(await readFile(join(projectPath, path)));
  await mkdir(dirname(absolute), { recursive: true });
  if (built === null) {
    await atomicWrite(absolute + NOTHING_TO_DO, '');
    return null;
  }
  await atomicWrite(absolute, built);
  return target;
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
