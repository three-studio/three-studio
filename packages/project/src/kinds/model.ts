import { readFile } from 'node:fs/promises';
import { readGlb, writeGlb } from '../copies/glb/container';
import { rewriteGlb } from '../copies/glb/rewrite';
import { encodeGeometry, geometryEncoderReady } from '../copies/meshopt';
import { imageFormatOf, processTexture } from '../images/textureProcessing';
import type { AssetKindBackend } from './kindBackend';

/**
 * Models small enough that opening them cannot be worth it.
 *
 * Deciding properly means parsing the whole container, and doing that to every
 * model of a project on every scan is not a trade worth making.
 */
const WORTH_OPENING_BYTES = 2 * 1024 * 1024;

/**
 * A model: the copy whose images are under their cap, and whose geometry is
 * made smaller where the loss has been measured, if the author allows it.
 */
export const modelBackend: AssetKindBackend = {
  id: 'model',

  copy: {
    async variant({ sizeBytes }, settings) {
      if (settings.kind !== 'model' || sizeBytes < WORTH_OPENING_BYTES) return null;
      return settings.compressGeometry ? `${settings.maxTextureSize}-c` : `${settings.maxTextureSize}`;
    },

    /**
     * Only `.glb`, and the rest is deliberate rather than unfinished.
     *
     * A `.gltf` names its images as separate files, and each of those **is** a
     * texture asset with a sidecar and a `maxSize` of its own — so it is already
     * covered, by the texture's copy. FBX and OBJ embed images in formats this
     * cannot take apart without a parser for each.
     *
     * Both of the author's answers reach the container: the cap governs the
     * images it carries, and the compression answer governs its geometry.
     */
    async make(file, settings) {
      if (settings.kind !== 'model') return null;
      const read = readGlb(await readFile(file));
      if (read === null) return null;

      const { maxTextureSize, compressGeometry } = settings;
      // The encoder carries a WASM module it compiles once. Awaited here because
      // `rewriteGlb` takes its encoder as it takes its image scaler, ready to run.
      if (compressGeometry) await geometryEncoderReady();
      const rewritten = await rewriteGlb(read, {
        scaleImage: async (bytes, mimeType) => {
          const format = imageFormatOf(mimeType);
          return format === null ? null : processTexture(bytes, format, maxTextureSize);
        },
        quantizeNormals: compressGeometry,
        quantizePositions: compressGeometry,
        quantizeTexCoords: compressGeometry,
        encodeGeometry: compressGeometry ? encodeGeometry : null,
      });
      return rewritten === null ? null : writeGlb(rewritten);
    },
  },
};
