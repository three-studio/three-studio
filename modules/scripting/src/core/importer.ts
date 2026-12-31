import { AssetImporter, fixedId } from '@three-studio/core';
import { scriptKind, type ScriptSettings } from './kind';

/**
 * Any file of TypeScript or JavaScript no other importer claims by a longer
 * name: a material written in TSL ends in `.material.ts`, which is read first.
 */
export class ScriptImporter extends AssetImporter<ScriptSettings> {
  readonly id = fixedId('importer', 'script');
  protected readonly definition = scriptKind;
  readonly directory = 'scripts';
  readonly extensions = ['ts', 'js'];
}
