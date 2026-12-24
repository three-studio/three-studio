import { fixedId, type AssetId } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import type { AssetHold } from '../../src/assets/AssetCache';
import type { AudioBufferLike } from '../../src/audio/AudioContextLike';
import { clipLoader } from '../../src/audio/clipLoader';
import { FakeContext } from './fakeContext';
import { clipsOf, type ClipSpec } from './rig';

/*
 * A sound's loader is where the web's own constraint lives: a decoded
 * `AudioBuffer` is 32-bit float whatever the file was, so three minutes of
 * stereo is sixty-odd megabytes and the budget has to be counted in bytes
 * rather than in clips. What the cache does of its values — one read for every
 * holder, eviction, `invalidate` — is `assetLoader.test.ts`'s to say; the
 * project here keeps nothing nobody holds, as a build does.
 */

const STEP = fixedId('asset', 'step');
const MUSIC = fixedId('asset', 'music');
const TALK = fixedId('asset', 'talk');
const WEIRD = fixedId('asset', 'weird');
const GONE = fixedId('asset', 'gone');
const CLIP_A = fixedId('asset', 'a');
const CLIP_B = fixedId('asset', 'b');

/** Samples of one channel that decode to forty megabytes: two such clips are past the budget. */
const FORTY_MB = 10_000_000;

function project(clips: Record<string, ClipSpec>, { failDecode = false } = {}) {
  const context = new FakeContext();
  context.decodeFails = failDecode;
  const made = clipsOf(clips, context);
  const hold = (assetId: AssetId): AssetHold<AudioBufferLike> => made.assets.hold(clipLoader, assetId);
  /** Holds a clip once it has landed, then gives it back: a play, over. */
  const play = async (assetId: AssetId): Promise<AudioBufferLike | null> => {
    const held = hold(assetId);
    const clip = await held.value;
    held.dispose();
    return clip;
  };
  return { ...made, hold, play };
}

describe('clipLoader', () => {
  it('decodes a clip once however many times it is asked for', async () => {
    const { assets, hold, loads } = project({ step: {} });
    const a = hold(STEP);
    const b = hold(STEP);

    expect(await a.value).toBe(await b.value);
    expect(loads).toEqual(['step']);
    expect(assets.stats.entries).toBe(1);
  });

  it('keeps a clip nothing is holding, because the next play is two seconds away', async () => {
    const { play, loads } = project({ step: {} });
    await play(STEP);
    await play(STEP);

    expect(loads).toEqual(['step']);
  });

  it('evicts the least recently used clip once the budget is passed', async () => {
    const { assets, play, loads } = project({ a: { length: FORTY_MB }, b: { length: FORTY_MB } });
    await play(CLIP_A);
    await play(CLIP_B);

    expect(assets.stats).toEqual({ entries: 1, held: 0, idleBytes: 40_000_000 });

    // And it is a real eviction, not a hidden hit: asking again re-reads.
    await play(CLIP_B);
    await play(CLIP_A);
    expect(loads).toEqual(['a', 'b', 'a']);
  });

  it('never evicts a clip something is still holding', async () => {
    const { hold, play, loads } = project({ a: { length: FORTY_MB }, b: { length: FORTY_MB } });
    const held = hold(CLIP_A);
    await held.value;
    await play(CLIP_B);
    await play(CLIP_A);

    expect(loads).toEqual(['a', 'b']);
    held.dispose();
  });

  it('downmixes to mono when the asset was imported that way', async () => {
    const { play } = project({ music: { channels: 2, forceMono: true } });

    expect((await play(MUSIC))?.numberOfChannels).toBe(1);
  });

  it('leaves the channels alone otherwise', async () => {
    const { play } = project({ music: { channels: 2 } });

    expect((await play(MUSIC))?.numberOfChannels).toBe(2);
  });

  it('answers null for an asset the project does not have, and reads nothing', async () => {
    const { play, loads } = project({});

    expect(await play(GONE)).toBeNull();
    expect(loads).toEqual([]);
  });

  it('does not retry a file the browser cannot decode, and says so once', async () => {
    const { play, loads, said } = project({ weird: {} }, { failDecode: true });
    expect(await play(WEIRD)).toBeNull();
    expect(await play(WEIRD)).toBeNull();

    // The answer stays. The browser will not learn this format before the page
    // reloads, and asking again would fetch the bytes for nothing.
    expect(loads).toEqual(['weird']);
    expect(said).toEqual(['[audio] could not decode weird Error: Unable to decode audio data']);
  });

  it('reads again a file whose read failed, and says each one that did', async () => {
    // A file being written, a network that dropped: a verdict from a race is
    // not one the next play should inherit.
    const step: ClipSpec = { unreadable: true };
    const { play, loads, said } = project({ step });
    expect(await play(STEP)).toBeNull();
    step.unreadable = false;
    expect(await play(STEP)).not.toBeNull();

    expect(loads).toEqual(['step', 'step']);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('could not load step');
    expect(said[0]).toContain('404');
  });

  it('says so when an asset asked to stream and was decoded instead', async () => {
    // The setting has been persisted since the importer was written, and the
    // runtime does not stream yet. Falling back to a decode is right — the sound
    // plays — but it is the opposite of what the asset asked for, and the cost is
    // the whole reason someone chose it: minutes of audio resident rather than
    // streamed. Two documents already claimed this warning existed; it did not.
    const { play, said } = project({ talk: { loadMode: 'stream' } });
    await play(TALK);

    expect(said).toHaveLength(1);
    expect(said[0]).toContain('set to stream');
    expect(said[0]).toMatch(/decoded into memory instead \(\d+(\.\d)? [kM]?B\)\.$/);
  });

  it('says nothing about an asset that asked to be decoded, which is most of them', async () => {
    const { play, said } = project({ step: {} });
    await play(STEP);

    expect(said).toEqual([]);
  });

  it('warns once per asset, not once per play', async () => {
    // A clip is read once, which is what makes this free. A warning per play
    // would fill the Console with the same line during exactly the moment it
    // needs to be readable.
    const { play, said } = project({ talk: { loadMode: 'stream' } });
    await play(TALK);
    await play(TALK);
    await play(TALK);

    expect(said).toHaveLength(1);
  });

  it('forgets a clip on demand, for a file replaced under the same id', async () => {
    const { assets, play, loads } = project({ step: {} });
    await play(STEP);
    assets.invalidate(STEP);
    await play(STEP);

    expect(loads).toEqual(['step', 'step']);
  });
});
