import { extensionOf } from '@three-studio/runtime';
import { Group } from 'three/webgpu';
import type { LoadedModel } from './loaded';

/**
 * Opens a model file, by the reader of its extension.
 *
 * The one place that has to know one format from another — everything
 * downstream sees an `Object3D`. It takes a URL rather than an asset id so the
 * import dialog can open a file that is not in the project yet, and
 * `modelLoader` one that is, through the same table.
 *
 * Each reader is a chunk of its own, asked for at the first file of its format:
 * 136 kB together, where a game ships models of one format, or none.
 */
export async function loadModelFromUrl(url: string): Promise<LoadedModel> {
  switch (extensionOf(url)) {
    case 'glb':
    case 'gltf':
      return (await import('./gltf')).readGltf(url);
    case 'fbx':
      return (await import('./fbx')).readFbx(url);
    case 'obj':
      return (await import('./obj')).readObj(url);
    default:
      // Not reachable through the asset browser, which only offers what the
      // importers claim, but a scene can name an id from a newer build.
      console.warn(`[assets] no loader for ${url.split(/[?#]/)[0]}; placing an empty object.`);
      return { object: new Group(), animations: [] };
  }
}
