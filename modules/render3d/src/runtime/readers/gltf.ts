import { isRecord } from '@three-studio/core';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { TextureLoader } from 'three/webgpu';
import type { LoadedModel } from './loaded';

/** The entry `index` of the list a glTF document holds under `name`, or `null` when it has none there. */
function entryOf(document: unknown, name: string, index: number): Record<string, unknown> | null {
  const list = isRecord(document) ? document[name] : null;
  const entry: unknown = Array.isArray(list) ? list[index] : null;
  return isRecord(entry) ? entry : null;
}

/**
 * Which image a texture draws, when that image is **embedded** in the file.
 *
 * `null` for everything else — a texture that names no source, or one whose
 * image has a `uri` and is therefore fetched from its own URL. Separated from
 * the plugin below because it is the whole of the decision, and a decision
 * inside a loader callback is one nothing can run.
 *
 * `json` is the file's own document, which `GLTFLoader` types as nothing and
 * checks no more: each field is checked as it is read.
 */
export function embeddedImageSource(json: unknown, textureIndex: number): number | null {
  const source = entryOf(json, 'textures', textureIndex)?.['source'];
  if (typeof source !== 'number') return null;
  return typeof entryOf(json, 'images', source)?.['bufferView'] === 'number' ? source : null;
}

/**
 * Decodes a glTF's embedded images through an `<img>` instead of through `fetch`.
 *
 * `ImageBitmapLoader` — which `GLTFLoader` picks whenever `createImageBitmap`
 * exists, so always here — loads an image by wrapping its bytes in a Blob,
 * making an object URL for it, and calling `fetch()` on that URL. **Chromium
 * refuses that fetch for a large blob**: `TypeError: Failed to fetch`, with
 * nothing else to go on. three catches it, prints `Couldn't load texture
 * <blob url>` and resolves to `null`, so the model arrives fully built, fully
 * lit, and completely grey — which reads as a broken exporter rather than as a
 * failed download.
 *
 * Measured in this app, on a 166 MB museum scan whose two JPEGs are 42 MB and
 * 38 MB. The ceiling is on the **blob**, not on the image: a 24 MiB blob
 * fetches and a 28 MiB one does not, while that same 8192x8192 JPEG decodes at
 * full size through `createImageBitmap`, and loads at full size through an
 * `<img>`, in the same renderer moments apart.
 *
 * So the embedded ones come in through `TextureLoader`, which is an `<img>` and
 * has no such ceiling. What that costs is the decode moving onto the main
 * thread, which is a hitch while a model loads — set against a texture that
 * otherwise never arrives at all.
 *
 * Only `bufferView` images, because they are the only ones that become blobs;
 * an image with a `uri` is fetched from `studio-asset://` by URL and never comes
 * near this. And registered *after* three's own texture extensions, which are
 * registered in its constructor and therefore run first: a texture declaring
 * KTX2, WebP or AVIF is claimed by them, and this only ever sees what is left.
 */
function withoutBlobFetch(loader: GLTFLoader): GLTFLoader {
  const textureLoader = new TextureLoader();

  loader.register((parser) => ({
    name: 'STUDIO_embedded_images_without_fetch',
    loadTexture(textureIndex: number) {
      const sourceIndex = embeddedImageSource(parser.json, textureIndex);
      if (sourceIndex === null) return null;

      // three's own path from here: the samplers, the colour space and the
      // `associations` map are its work, and only the decode changes.
      return parser.loadTextureImage(textureIndex, sourceIndex, textureLoader);
    },
  }));

  return loader;
}

/**
 * A glTF, or a GLB.
 *
 * DRACO and KTX2 are not wired up: their decoders are binaries that have to be
 * served next to the app *and* next to an exported build, which is a build
 * pipeline question rather than a loading one. Meshopt is, because it is a
 * plain module that bundles — and it is what glTF-Transform emits by default,
 * so it covers a good share of what people actually have.
 */
export async function readGltf(url: string): Promise<LoadedModel> {
  const { scene, animations } = await withoutBlobFetch(new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)).loadAsync(url);
  return { object: scene, animations };
}
