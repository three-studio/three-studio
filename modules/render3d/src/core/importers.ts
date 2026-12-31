import { AssetImporter, fixedId, isRecord, type TextReader } from '@three-studio/core';
import { CompanionSet, relativeDirname, relativeJoin } from './companions';
import {
  materialKind,
  modelFormat,
  modelKind,
  shaderKind,
  type MaterialSettings,
  type ModelSettings,
  type ShaderSettings,
} from './kinds';

/**
 * What every model format shares: its kind and its folder. Each format says
 * which `format` variant its files start with.
 */
abstract class ModelImporter extends AssetImporter<ModelSettings> {
  protected readonly definition = modelKind;
  readonly directory = 'models';
}

/**
 * glTF and GLB — the format to author against, since it carries PBR materials
 * the renderer maps straight onto node materials.
 *
 * `.glb` packs everything into one file. `.gltf` does not: it names its buffers
 * and images, and copying it alone leaves a file that cannot find its own
 * geometry.
 */
export class GltfImporter extends ModelImporter {
  readonly id = fixedId('importer', 'model.gltf');
  readonly extensions = ['glb', 'gltf'];
  override get label(): string {
    return 'glTF';
  }

  override defaultSettings(): ModelSettings {
    return { ...modelKind.create(), format: modelFormat('gltf') };
  }

  /**
   * Read from the file rather than guessed from the name: an exporter is free
   * to call the buffer anything, and most do.
   */
  override async companions(fileName: string, read: TextReader): Promise<readonly string[]> {
    if (!fileName.toLowerCase().endsWith('.gltf')) return [];

    const text = await read(fileName);
    if (text === null) return [];

    const found = new CompanionSet();
    try {
      const document: unknown = JSON.parse(text);
      for (const list of ['buffers', 'images']) {
        const items = isRecord(document) ? document[list] : undefined;
        if (!Array.isArray(items)) continue;
        for (const item of items) if (isRecord(item) && typeof item['uri'] === 'string') found.add(item['uri']);
      }
    } catch {
      // Malformed: import the file as it is rather than refuse it, and let the
      // loader produce the error the author can act on.
    }
    return found.toArray();
  }
}

/**
 * FBX — what comes out of every DCC tool, and the format most likely to arrive
 * in the wrong units.
 *
 * Self-contained: textures are embedded or referenced absolutely, so there is
 * nothing to bring along.
 */
export class FbxImporter extends ModelImporter {
  readonly id = fixedId('importer', 'model.fbx');
  readonly extensions = ['fbx'];
  override get label(): string {
    return 'FBX';
  }

  override defaultSettings(): ModelSettings {
    return { ...modelKind.create(), format: modelFormat('fbx') };
  }
}

/** `map_Kd`, `bump`, `disp`, `decal`, `norm`, `refl` — every map an `.mtl` names. */
const MTL_MAP = /^\s*(?:map_\w+|bump|disp|decal|norm|refl)\s+(.+)$/gm;
const OBJ_LIBRARY = /^\s*mtllib\s+(.+)$/gm;

/**
 * OBJ — what turns up from everywhere else, with an older material model that
 * three approximates.
 *
 * Two levels of reference: the `.obj` names a `.mtl`, and the `.mtl` names the
 * textures. Only the second level carries the maps, so following just the first
 * gives a model that imports and renders white.
 */
export class ObjImporter extends ModelImporter {
  readonly id = fixedId('importer', 'model.obj');
  readonly extensions = ['obj'];
  override get label(): string {
    return 'OBJ';
  }

  override defaultSettings(): ModelSettings {
    return { ...modelKind.create(), format: modelFormat('obj') };
  }

  override async companions(fileName: string, read: TextReader): Promise<readonly string[]> {
    const text = await read(fileName);
    if (text === null) return [];

    const found = new CompanionSet();
    for (const match of text.matchAll(OBJ_LIBRARY)) {
      // Forward slashes before anything reads it: a Windows exporter writes
      // `mats\tree.mtl`, and the reader beside the model looks for a folder.
      const library = match[1]?.trim().replace(/\\/g, '/');
      found.add(library);
      if (library === undefined || library === '') continue;

      const mtl = await read(library);
      // Named but not there. The import still proceeds; the load warns.
      if (mtl === null) continue;

      // Relative to the library, not to the model that names it: an `.mtl` one
      // folder down means its `map_Kd wood.png` is in that folder too.
      const libraryDir = relativeDirname(library);
      for (const map of mtl.matchAll(MTL_MAP)) {
        // Options come before the file name: `map_Kd -s 1 1 1 wood.png`.
        const texture = map[1]?.trim().split(/\s+/).at(-1);
        if (texture === undefined) continue;
        found.add(relativeJoin(libraryDir, texture));
      }
    }
    return found.toArray();
  }
}

/**
 * The materials the editor writes, and a bare `.json`: projects already have
 * such files with sidecars, and reclassifying one would orphan its sidecar and
 * break every scene that references it. A double extension is asked first,
 * whoever registered it, so another kind's `.json` is never taken for one.
 */
export class MaterialImporter extends AssetImporter<MaterialSettings> {
  readonly id = fixedId('importer', 'material');
  protected readonly definition = materialKind;
  readonly directory = 'materials';
  readonly extensions = ['json'];
  override readonly suffixes = ['.material.ts', '.material.js', '.material.json'];

  override defaultSettings(fileName: string): MaterialSettings {
    return { ...materialKind.create(), authoring: isTslMaterial(fileName) ? 'tsl' : 'preset' };
  }
}

/** True for a material authored as a TSL module rather than a preset. */
function isTslMaterial(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return lower.endsWith('.material.ts') || lower.endsWith('.material.js');
}

/** A shader's source, read as it is. */
export class ShaderImporter extends AssetImporter<ShaderSettings> {
  readonly id = fixedId('importer', 'shader');
  protected readonly definition = shaderKind;
  readonly directory = 'shaders';
  readonly extensions = ['wgsl'];
}
