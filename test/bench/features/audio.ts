import { audioSourceType, createEntity, fixedId } from '@three-studio/core';
import { QuietContext } from '../../../packages/runtime/test/audio/fakeContext';
import { serveClips } from '../../../packages/runtime/test/audio/rig';
import type { Feature } from '../feature';
import { onGrid } from '../moduleBench';

const HUM = fixedId('asset', 'hum');

/** A second of a 100 Hz tone as a mono WAV of 16 bits, too faint to be heard where the harness runs. */
function hum(): Uint8Array {
  const rate = 8000;
  const view = new DataView(new ArrayBuffer(44 + rate * 2));
  const text = (at: number, value: string): void => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(at + i, value.charCodeAt(i));
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + rate * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  // PCM, one channel, then the rate, bytes a second, bytes a sample, bits a sample.
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, rate * 2, true);
  for (let i = 0; i < rate; i += 1) view.setInt16(44 + i * 2, 8 * Math.sin((2 * Math.PI * 100 * i) / rate), true);
  return new Uint8Array(view.buffer);
}

export const audio: Feature = {
  id: 'audio',
  registers: ['audio', 'audioSource', 'audioListener'],
  sources: [
    'packages/core/src/assets/import/importers/AudioImporter.ts',
    'packages/core/src/assets/kinds/audio.ts',
    'packages/core/src/components/audioListener',
    'packages/core/src/components/audioSource',
    'packages/editor/src/audio',
    'packages/editor/src/components/audioListener',
    'packages/editor/src/components/audioSource',
    'packages/editor/src/import/preview/AudioPreview.ts',
    'packages/editor/src/services/audio.ts',
    'packages/runtime/src/audio',
    'packages/runtime/src/behaviour/audio.ts',
  ],
  needs: [],
  bench: {
    unit: (index) => {
      const source = { ...audioSourceType.create(), assetId: HUM, playOnStart: true, loop: true };
      return onGrid(createEntity('Speaker', [source]), index, 1.5);
    },
    count: { node: 1000, app: 100 },
    settleFrames: 60,
    bytesPerFrame: 64,
    files: () => [{ assetId: HUM, path: 'audio/hum.wav', contents: hum() }],
    inNode: () => {
      const audioContext = new QuietContext();
      const { assets, dispose } = serveClips({ [HUM]: { duration: 1 } }, audioContext);
      return { options: { audioContext, assets }, dispose };
    },
  },
};
