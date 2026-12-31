import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { FileLoader, LoaderUtils } from 'three/webgpu';
import type { LoadedModel } from './loaded';

/**
 * An OBJ, which does not describe itself: it names its material library in a
 * `mtllib` line that `OBJLoader` does not follow on its own, so the file is read
 * first, the `.mtl` loaded, and only then parsed. Without that an OBJ arrives in
 * three's default white, which reads as a broken import rather than as "you did
 * not load the materials".
 */
export async function readObj(url: string): Promise<LoadedModel> {
  const path = url.split(/[?#]/)[0] ?? url;
  const text = await new FileLoader().loadAsync(url);
  if (typeof text !== 'string') throw new Error(`${path} was not read as text`);
  const loader = new OBJLoader();

  const library = /^\s*mtllib\s+(.+)$/m.exec(text)?.[1]?.trim();
  if (library !== undefined && library !== '') {
    try {
      // `extractUrlBase` is three's own, and it handles the cases a
      // `lastIndexOf('/')` does not — query strings, and a bare name.
      const libraryUrl = LoaderUtils.extractUrlBase(url) + library;
      // A `.mtl` names its textures relative to *itself*, not to the model
      // that names it. Both paths point at its own folder, or an `.mtl` one
      // level down loses every map it declares.
      const libraryBase = LoaderUtils.extractUrlBase(libraryUrl);
      const materials = await new MTLLoader()
        .setPath(libraryBase)
        .setResourcePath(libraryBase)
        .loadAsync(libraryUrl.slice(libraryBase.length));
      materials.preload();
      loader.setMaterials(materials);
    } catch (cause) {
      // A missing `.mtl` is worth saying, but not worth losing the geometry
      // over — the model still loads, untextured.
      console.warn(`[assets] could not load ${library} for ${path}`, cause);
    }
  }

  return { object: loader.parse(text), animations: [] };
}
