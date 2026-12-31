import { defineAssetLoader, imageBytes } from '@three-studio/runtime';
import type { Object3D, Source } from 'three/webgpu';
import { applyModelSettings } from './model/importSettings';
import { disposeModel, modelResources } from './model/resources';
import { loadModelFromUrl } from './readers';

/**
 * A model file as its import dressed it: the one every placement is a clone of.
 * Never drawn itself.
 */
export const modelLoader = defineAssetLoader<Object3D>({
  id: 'model',
  async load({ url, settings }) {
    if (settings.kind !== 'model') return null;
    const { object, animations } = await loadModelFromUrl(url);
    // Before any clone: the settings describe the file, and applying them per
    // placement would repeat the work once per copy of the same prop.
    return applyModelSettings(object, settings, animations);
  },
  bytes: modelBytes,
  free: disposeModel,
});

/** About what a model holds: each distinct geometry's arrays, and each distinct image. */
function modelBytes(object: Object3D): number {
  const { geometries, textures } = modelResources(object);

  // By array, not by attribute: interleaved attributes share one.
  const arrays = new Set<ArrayBufferView>();
  for (const geometry of geometries) {
    for (const attribute of Object.values(geometry.attributes)) arrays.add(attribute.array);
    for (const targets of Object.values(geometry.morphAttributes)) {
      for (const attribute of targets ?? []) arrays.add(attribute.array);
    }
    const index = geometry.getIndex();
    if (index !== null) arrays.add(index.array);
  }

  let bytes = 0;
  for (const array of arrays) bytes += array.byteLength;
  // By source, not by texture: a glTF that samples one image twice clones it.
  const sources = new Set<Source<unknown>>();
  for (const texture of textures) {
    if (sources.has(texture.source)) continue;
    sources.add(texture.source);
    bytes += imageBytes(texture);
  }
  return bytes;
}
