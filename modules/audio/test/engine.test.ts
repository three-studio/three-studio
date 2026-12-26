import { fixedId } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import type { AudioContextLike } from '../src/runtime/engine/AudioContextLike';
import { AudioEngine } from '../src/runtime/engine/AudioEngine';
import { pageAudio } from '../src/runtime/pageAudio';
import { FakeContext } from './fakeContext';
import { clipsOf, flush, rig } from './rig';

/*
 * The engine, and the ceiling underneath it.
 *
 * The one thing here that is not a runtime assertion is `RealContextFits`: it
 * proves at compile time that a real `AudioContext` satisfies the structural
 * contract. Without it the contract could drift until the day someone tries to
 * construct an engine in a browser, which is exactly the day nobody is looking
 * at a type error.
 */
type RealContextFits = AudioContext extends AudioContextLike ? true : never;
const realContextFits: RealContextFits = true;

const STEP = fixedId('asset', 'step');
const GONE = fixedId('asset', 'gone');

describe('AudioContextLike', () => {
  it('is satisfied by the browser`s own AudioContext', () => {
    expect(realContextFits).toBe(true);
  });
});

describe('AudioEngine', () => {
  it('refuses a source with no clip, quietly', async () => {
    const { engine, warnings } = rig();
    const voice = engine.play({ assetId: null });
    await flush();

    expect(voice.state).toBe('failed');
    expect(engine.voices).toHaveLength(0);
    // A source that was just added has no clip yet. Warning about it once per
    // frame would bury the warnings that mean something.
    expect(warnings).toEqual([]);
  });

  it('says so once when the asset is not in the project', async () => {
    const { engine, warnings } = rig();
    const voice = engine.play({ assetId: GONE });
    await flush();

    expect(voice.state).toBe('failed');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('gone');
  });

  it('tells a failed voice`s listeners it is over, rather than leaving them waiting', async () => {
    const { engine } = rig();
    const seen: string[] = [];
    const voice = engine.play({ assetId: GONE });
    voice.on('ended', () => seen.push('ended'));
    await flush();

    expect(seen).toEqual(['ended']);
  });

  it('opens the page`s output at its first play, and not for one that cannot be', async () => {
    const context = new FakeContext();
    const { assets } = clipsOf({ step: { duration: 1 } }, context);
    const engine = new AudioEngine({ assets });
    engine.play({ assetId: null });
    engine.play({ assetId: GONE });
    engine.update();
    expect(pageAudio().opened).toBeNull();

    const voice = engine.play({ assetId: STEP });
    expect(pageAudio().opened).toBe(context);
    await flush();
    expect(voice.state).toBe('playing');
  });

  it('refuses every sound where the page has no Web Audio, and breaks nothing', () => {
    const { assets } = clipsOf({ step: { duration: 1 } }, null);
    const engine = new AudioEngine({ assets });

    expect(engine.play({ assetId: STEP }).state).toBe('failed');
    expect(engine.voices).toHaveLength(0);
    expect(() => {
      engine.setMasterVolume(0.5);
      engine.setSuspended(true);
      engine.update();
      engine.dispose();
    }).not.toThrow();
  });

  it('goes silent when suspended without touching the shared context', () => {
    const { context, engine } = rig();
    engine.setSuspended(true);

    expect(engine.mixer.rootGain()).toBe(0);
    // The context is shared with the editor's preview: suspending it would take
    // that down too.
    expect(context.state).toBe('running');

    engine.setSuspended(false);
    expect(engine.mixer.rootGain()).toBe(1);
  });

  it('does not undo a mute the game asked for when the tab comes back', () => {
    // Pausing and backgrounding go through `setSuspended`; a settings screen
    // goes through `setMasterMute`. Sharing one flag between them means a player
    // who muted the game hears it again the moment they switch tabs and back.
    const { engine } = rig();
    engine.setMasterMute(true);

    engine.setSuspended(true);
    expect(engine.mixer.rootGain()).toBe(0);

    engine.setSuspended(false);
    expect(engine.mixer.rootGain()).toBe(0);

    engine.setMasterMute(false);
    expect(engine.mixer.rootGain()).toBe(1);
  });

  it('stops no sound to make room for one the project does not have', async () => {
    const { engine } = rig({ step: { duration: 10 } }, { maxVoices: 1 });
    const heard = engine.play({ assetId: STEP, priority: 200 });
    await flush();

    engine.play({ assetId: GONE, priority: 0 });
    expect(heard.state).toBe('playing');
  });

  it('stops everything it owns when it is disposed', async () => {
    const { engine } = rig({ step: { duration: 10 } });
    engine.play({ assetId: STEP });
    await flush();
    expect(engine.voices).toHaveLength(1);

    engine.dispose();
    expect(engine.voices).toHaveLength(0);
    expect(engine.play({ assetId: STEP }).state).toBe('failed');
  });
});

/*
 * Play paused, or a page nobody looks at. Web Audio plays by the page's clock,
 * which runs on: whatever an engine plays has to stand still by itself, or a
 * sound of two seconds is over after a pause of two seconds.
 */
describe('a game its host holds', () => {
  it('has a sound stand where it was, and go on from there', async () => {
    const { context, engine } = rig({ step: { duration: 2 } });
    const voice = engine.play({ assetId: STEP });
    await flush();
    context.advance(0.5);

    engine.setSuspended(true);
    // Once the engine has gone quiet: cut at once, it is heard as a click.
    expect(context.sources[0]?.stopped).toBeCloseTo(0.52);
    context.advance(10);
    // What a step of a paused game runs.
    engine.update();
    expect(voice.state).toBe('playing');
    expect(voice.elapsed).toBe(0.5);

    engine.setSuspended(false);
    expect(context.sources[1]?.started).toEqual({ when: 10.5, offset: 0.5 });
    context.advance(1.4);
    engine.update();
    expect(voice.state).toBe('playing');
    context.advance(0.2);
    engine.update();
    expect(voice.state).toBe('stopped');
  });

  it('leaves each sound what was left of its delay and of its fades', async () => {
    const { context, engine } = rig({ step: { duration: 10 } });
    engine.play({ assetId: STEP, delay: 2, fadeIn: 1 });
    engine.play({ assetId: STEP, volume: 0.8, fadeIn: 2 });
    const leaving = engine.play({ assetId: STEP });
    await flush();
    leaving.stop(2);
    context.advance(0.5);

    engine.setSuspended(true);
    context.advance(10);
    engine.update();
    expect(engine.voices).toHaveLength(3);
    engine.setSuspended(false);

    // A second and a half of each, from 10.5.
    const [delayed, , left] = context.sources.slice(3);
    expect(delayed?.started).toEqual({ when: 12, offset: 0 });
    expect(left?.stopped).toBe(12);
    // Each voice's own gain, after the mixer's six and before its dry branch.
    const fades = [6, 8, 10].map((index) => context.gains[index]?.gain.lastRamp);
    expect(fades).toEqual([
      { value: 1, time: 13 },
      { value: 0.8, time: 12 },
      { value: 0, time: 12 },
    ]);
  });

  it('is heard doing what a step asked of it once it goes on', async () => {
    const { context, engine } = rig({ step: { duration: 10 } });
    const [paused, resumed, stopped, leaving] = [1, 2, 3, 4].map(() => engine.play({ assetId: STEP }));
    await flush();
    resumed?.pause();
    context.advance(1);

    engine.setSuspended(true);
    const asked = engine.play({ assetId: STEP, startOffset: 3 });
    await flush();
    paused?.pause();
    resumed?.resume();
    stopped?.stop();
    leaving?.stop(2);
    context.advance(5);
    expect(asked).toMatchObject({ state: 'playing', elapsed: 3 });
    expect(context.sources).toHaveLength(4);

    engine.setSuspended(false);
    expect(context.sources.slice(4).map(({ started, stopped: until }) => ({ ...started, until }))).toEqual([
      { when: 6, offset: 0, until: null },
      { when: 6, offset: 1, until: 8 },
      { when: 6, offset: 3, until: null },
    ]);
  });
});

describe('the voice ceiling', () => {
  it('admits everything under the ceiling', async () => {
    const { engine } = rig({ step: { duration: 10 } }, { maxVoices: 3 });
    for (let i = 0; i < 3; i++) engine.play({ assetId: STEP });
    await flush();

    expect(engine.voices).toHaveLength(3);
  });

  it('steals the least important voice when the ceiling is reached', async () => {
    const { engine } = rig({ step: { duration: 10 } }, { maxVoices: 2 });
    const important = engine.play({ assetId: STEP, priority: 0 });
    const throwaway = engine.play({ assetId: STEP, priority: 200 });
    await flush();

    const newcomer = engine.play({ assetId: STEP, priority: 10 });
    await flush();

    expect(throwaway.state).toBe('stopped');
    expect(important.state).toBe('playing');
    expect(newcomer.state).toBe('playing');
    expect(engine.voices).toHaveLength(2);
  });

  it('refuses a newcomer that matters less than everything already playing', async () => {
    const { engine } = rig({ step: { duration: 10 } }, { maxVoices: 2 });
    engine.play({ assetId: STEP, priority: 0 });
    engine.play({ assetId: STEP, priority: 0 });
    await flush();

    const refused = engine.play({ assetId: STEP, priority: 100 });
    await flush();

    expect(refused.state).toBe('failed');
    expect(engine.voices).toHaveLength(2);
  });

  it('takes the oldest of two voices that matter the same', async () => {
    const { context, engine } = rig({ step: { duration: 10 } }, { maxVoices: 2 });
    const first = engine.play({ assetId: STEP, priority: 50 });
    await flush();
    context.advance(1);
    const second = engine.play({ assetId: STEP, priority: 50 });
    await flush();

    engine.play({ assetId: STEP, priority: 50 });
    await flush();

    expect(first.state).toBe('stopped');
    expect(second.state).toBe('playing');
  });

  it('costs nothing at all when it refuses', async () => {
    const { context, engine } = rig({ step: { duration: 10 } }, { maxVoices: 1 });
    engine.play({ assetId: STEP, priority: 0 });
    await flush();
    const sourcesBefore = context.sources.length;

    engine.play({ assetId: STEP, priority: 99 });
    await flush();

    expect(context.sources).toHaveLength(sourcesBefore);
  });
});
