import { formatBytes } from '@three-studio/core';
import { defineAssetLoader } from '@three-studio/runtime';
import type { AudioBufferLike, AudioContextLike } from './engine/AudioContextLike';
import { pageAudio } from './pageAudio';

/**
 * Sixty-four megabytes of decoded audio that nothing holds: the normal case is
 * playing the same footstep again two seconds later, and throwing a clip away
 * to decode it again is the wrong economy.
 *
 * The number is in *bytes and not in clips* because a decoded `AudioBuffer` is
 * 32-bit float whatever the file was: `seconds × sampleRate × channels × 4`.
 * Three minutes of 44.1 kHz stereo is about 63 MB on its own, which is why a
 * count of entries would be a budget that means nothing. And it is a budget of
 * the clips' own, in every host: the player keeps no other file nothing holds,
 * and a clip a script plays by its id, which no scene names, would be read and
 * decoded again at each play.
 */
const IDLE_CLIP_BYTES = 64 * 1024 * 1024;

/**
 * How a sound's file becomes what a voice plays: fetched, decoded, and mixed
 * down to one channel when its settings say so.
 *
 * The asset's imported `gain` is deliberately **not** baked in here. It is a
 * constant multiplier, and a voice already owns a gain node — folding it into
 * that node's value costs nothing, while baking it into the samples would mean
 * a pass over every sample and a second copy of the buffer for a value the
 * author can change in the import dialog. `forceMono` *is* baked in, because a
 * downmix cannot be folded into a scalar.
 */
export const clipLoader = defineAssetLoader<AudioBufferLike>({
  id: 'audio',
  idleBudgetBytes: IDLE_CLIP_BYTES,
  bytes: bytesOf,
  // What *Streaming* asks for is not to wait for the whole file, nor to hold it
  // from a scene's start to its end: it is read at its first play.
  ahead: (settings) => settings.kind !== 'audio' || settings.loadMode !== 'stream',
  async load({ assetId, url, settings }) {
    const context = pageAudio().open();
    if (context === null || settings.kind !== 'audio') return null;

    // A rejection, and so not final: a `studio-asset://` read can fail because
    // the file was being written, and the next play should try again rather
    // than inherit a verdict from a race.
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    const file = await response.arrayBuffer();

    let clip: AudioBufferLike;
    try {
      clip = await context.decodeAudioData(file);
    } catch (cause) {
      // Final, unlike a read that failed: the browser cannot decode this format
      // and will not learn to before the page reloads.
      console.warn(`[audio] could not decode ${assetId}`, cause);
      return null;
    }

    if (settings.loadMode === 'stream') {
      // Persisted since the importer was written, and not implemented: a stream
      // is a `MediaElementAudioSourceNode`, a different kind of node with its
      // own limits, and it was left for later. Decoding it instead is the right
      // fallback — the sound plays — but it is not what the asset asked for,
      // and the cost is the whole point of the setting: two minutes of stereo
      // is tens of megabytes resident. Said once per asset, since a clip is
      // read once.
      console.warn(
        `[audio] ${assetId} is set to stream, which is not supported yet; ` +
          `it has been decoded into memory instead (${formatBytes(bytesOf(clip))}).`,
      );
    }
    return settings.forceMono ? downmixed(context, clip) : clip;
  },
});

/**
 * Averages the channels into one.
 *
 * Positional audio needs mono anyway — a `PannerNode` places a source at a
 * point, and a stereo image at a point is a contradiction the browser resolves
 * by ignoring one of the two.
 */
function downmixed(context: AudioContextLike, clip: AudioBufferLike): AudioBufferLike {
  if (clip.numberOfChannels <= 1) return clip;
  const mono = context.createBuffer(1, clip.length, clip.sampleRate);
  const out = mono.getChannelData(0);
  for (let channel = 0; channel < clip.numberOfChannels; channel++) {
    const samples = clip.getChannelData(channel);
    for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) + (samples[i] ?? 0);
  }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) / clip.numberOfChannels;
  return mono;
}

function bytesOf(clip: AudioBufferLike): number {
  return clip.length * clip.numberOfChannels * 4;
}
