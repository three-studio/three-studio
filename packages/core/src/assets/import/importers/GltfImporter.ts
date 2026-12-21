import type { TextReader } from '../AssetImporter';
import { CompanionSet } from '../companions';
import { modelFormat, modelKind, type ModelSettings } from '../../kinds';
import { isRecord } from '../../../conform';
import { fixedId } from '../../../ids';
import { ModelImporter } from './ModelImporter';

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
