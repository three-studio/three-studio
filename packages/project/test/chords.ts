import { AssetImporter, fixedId, type TextReader } from '@three-studio/core';
import { signalKind } from '../../../test/samples/core';

/** A chord: a signal made of the files it names, one a line, which come with it. */
export class ChordImporter extends AssetImporter<ReturnType<typeof signalKind.create>> {
  readonly id = fixedId('importer', 'test.chord');
  protected readonly definition = signalKind;
  readonly directory = 'signals';
  readonly extensions = ['chord'];

  override async companions(fileName: string, read: TextReader): Promise<readonly string[]> {
    return ((await read(fileName)) ?? '').split('\n').filter((line) => line !== '');
  }
}
