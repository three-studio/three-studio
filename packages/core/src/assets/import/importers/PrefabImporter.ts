import { AssetImporter } from '../AssetImporter';
import { prefabKind, type PrefabSettings } from '../../kinds';
import { fixedId } from '../../../ids';

/**
 * Prefabs, by their double extension alone: a bare `.json` is whichever
 * importer's claims it, a material's for one.
 */
export class PrefabImporter extends AssetImporter<PrefabSettings> {
  readonly id = fixedId('importer', 'prefab');
  protected readonly definition = prefabKind;
  readonly directory = 'prefabs';
  readonly extensions = [];
  override readonly suffixes = ['.prefab.json'];
}
