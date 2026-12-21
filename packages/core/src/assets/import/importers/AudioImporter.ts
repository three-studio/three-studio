import { AssetImporter } from '../AssetImporter';
import { audioKind, type AudioSettings } from '../../kinds';
import { fixedId } from '../../../ids';

export class AudioImporter extends AssetImporter<AudioSettings> {
  readonly id = fixedId('importer', 'audio');
  protected readonly definition = audioKind;
  readonly directory = 'audio';
  readonly extensions = ['mp3', 'ogg', 'wav', 'm4a', 'aac', 'flac', 'opus'];
}
