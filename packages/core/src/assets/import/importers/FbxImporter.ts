import { modelFormat, modelKind, type ModelSettings } from '../../kinds';
import { fixedId } from '../../../ids';
import { ModelImporter } from './ModelImporter';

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
