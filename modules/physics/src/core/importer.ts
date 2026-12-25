import { AssetImporter, fixedId } from '@three-studio/core';
import { physicsMaterialKind, type PhysicsMaterialSettings } from './kind';

/** Its double extension alone: a bare `.json` is a material's. */
export class PhysicsMaterialImporter extends AssetImporter<PhysicsMaterialSettings> {
  readonly id = fixedId('importer', 'physicsMaterial');
  protected readonly definition = physicsMaterialKind;
  readonly directory = 'physics-materials';
  readonly extensions = [];
  override readonly suffixes = ['.physics-material.json'];
}
