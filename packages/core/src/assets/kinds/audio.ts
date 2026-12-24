import { checks, orNull, RecordReader, type DecodePath, type Decoded } from '../../decoded';
import type { Infer, Schema } from '../../fieldSchema';
import { defineAssetKind } from '../kindDefinition';

/** What a sound file turned out to be, read once when it was decoded. */
export interface ClipFacts {
  /** Length in seconds, at the file's own rate. */
  readonly seconds: number;
  readonly channels: number;
  readonly sampleRate: number;
}

function decodeClipFacts(value: unknown, path: DecodePath): Decoded<ClipFacts> {
  const facts = new RecordReader(value, path);
  return facts.done({
    seconds: facts.read('seconds', checks.number),
    channels: facts.read('channels', checks.number),
    sampleRate: facts.read('sampleRate', checks.number),
  });
}

export const audioSettings = {
  /**
   * Unity calls this "load type". A decoded `AudioBuffer` costs roughly ten
   * times the file size in RAM, so minutes-long music streams while short
   * effects are decoded once and reused. Most imports are short effects, so
   * they decode; long music is switched to streaming by hand.
   */
  loadMode: {
    type: 'enum',
    label: 'Load type',
    default: 'decode',
    options: [
      { value: 'decode', label: 'Decompress on load' },
      { value: 'stream', label: 'Streaming' },
    ],
  },
  /** Applied on top of each source's own volume. */
  gain: { type: 'number', label: 'Gain', default: 1, min: 0, max: 4, step: 0.01 },
  /** Collapses stereo to mono, which positional audio needs anyway. */
  forceMono: { type: 'boolean', label: 'Force mono', default: false },
  /**
   * What the file turned out to be, or `null`.
   *
   * `null` for two legitimate reasons: a file dropped into `assets/` from
   * outside the editor never passed through the import dialog, and a file this
   * browser cannot decode has no facts to report. The browser is the only thing
   * here that can read them — there is no `decodeAudioData` under Node — so the
   * main process cannot fill them in, and asking it to would mean a header
   * parser per format for three numbers of display. One field, all three or
   * none: a clip is never half read.
   */
  facts: { type: 'custom', label: 'Facts', default: null, decode: orNull(decodeClipFacts), fromFile: true },
} as const satisfies Schema;

export type AudioSettings = { readonly kind: 'audio' } & Infer<typeof audioSettings>;

declare module '../kind' {
  interface AssetKinds {
    audio: AudioSettings;
  }
}

export const audioKind = defineAssetKind({
  id: 'audio',
  version: 1,
  label: 'Audio',
  plural: 'Audio',
  order: 70,
  settings: audioSettings,
});
