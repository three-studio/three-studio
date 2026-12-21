import { isTslMaterial } from '../../schema';
import {
  materialKind,
  physicsMaterialKind,
  prefabKind,
  scriptKind,
  shaderKind,
  type MaterialSettings,
  type PhysicsMaterialSettings,
  type PrefabSettings,
  type ScriptSettings,
  type ShaderSettings,
} from '../../kinds';
import { AssetImporter } from '../AssetImporter';
import { fixedId } from '../../../ids';

/**
 * The formats the editor writes itself, plus the two source kinds.
 *
 * They share a file because none of them has anything to decide at import time:
 * a prefab and a material come out of the editor already shaped, and a script
 * is a module. Giving each a file of its own would be nine lines of ceremony
 * around one line of answer.
 */

/**
 * Prefabs, registered before materials.
 *
 * Both end in `.json`, and a bare `.json` has to keep landing on `material` —
 * projects already have such files with sidecars, and reclassifying one would
 * orphan its sidecar and break every scene that references it. So the prefab
 * importer claims only its double extension, and the material importer takes
 * the ambiguous rest.
 */
export class PrefabImporter extends AssetImporter<PrefabSettings> {
  readonly id = fixedId('importer', 'prefab');
  protected readonly definition = prefabKind;
  readonly directory = 'prefabs';
  readonly extensions = [];
  override readonly suffixes = ['.prefab.json'];
}

/** Registered before materials too, which take every `.json` left over (see `PrefabImporter`). */
export class PhysicsMaterialImporter extends AssetImporter<PhysicsMaterialSettings> {
  readonly id = fixedId('importer', 'physicsMaterial');
  protected readonly definition = physicsMaterialKind;
  readonly directory = 'physics-materials';
  readonly extensions = [];
  override readonly suffixes = ['.physics-material.json'];
}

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

export class ScriptImporter extends AssetImporter<ScriptSettings> {
  readonly id = fixedId('importer', 'script');
  protected readonly definition = scriptKind;
  readonly directory = 'scripts';
  readonly extensions = ['ts', 'js'];
}

export class ShaderImporter extends AssetImporter<ShaderSettings> {
  readonly id = fixedId('importer', 'shader');
  protected readonly definition = shaderKind;
  readonly directory = 'shaders';
  readonly extensions = ['wgsl'];
}
