import { assertDefined, createAudioSourceEntity, fixedId, type AudioSourceComponent } from '@three-studio/core';
import { Object3D } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { Audition } from '../src/audio/audition';
import { pageAudio } from '@three-studio/runtime';
import { addEntity, setComponentNestedField } from '../src/commands/sceneCommands';
// The runtime's fake, reused rather than copied. It is a hundred lines of
// arithmetic standing in for Web Audio, and a second copy here would drift from
// the first the moment either engine grew a node.
import { FakeContext } from '../../runtime/test/audio/fakeContext';
import { clipsOf } from '../../runtime/test/audio/rig';
import { builtInRegistries } from './registries';
import { testServices } from './services';
import { createNotificationsService } from '../src/services/notifications';
import type { DocumentsService } from '../src/services/documents';

const registries = builtInRegistries();

/*
 * The editor's audition, driven by hand.
 *
 * This file exists because of two bugs that had nothing in common except where
 * they lived. `audition.ts` owns a frame loop, and a frame loop is exactly the
 * kind of thing that keeps working until it silently does not: after a pause and
 * a resume it stopped being scheduled, so the sound went on being audible while
 * never being advanced — never retired, its clip held for the life of the window.
 * Nothing could see that, because the file could not be loaded under node at all:
 * it reached for `AudioContext` and `requestAnimationFrame` directly.
 *
 * So the context is the page's, which a test stands its own in for, the frames
 * are a parameter, and the loop is driven a frame at a time below.
 */

const CLIP = fixedId('asset', 'clip-1');
const DURATION = 4;

/**
 * The mixer builds a root and one gain per bus before any voice exists, so the
 * first voice's own gain is the seventh. Brittle by nature, which is why it is
 * named here — the same convention `runtime/test/audio/voice.test.ts` uses.
 */
const VOICE_GAIN = 6;

/** Drives the loop by hand, and moves the clock with it. */
class Frames {
  private pending = new Map<number, () => void>();
  private next = 1;

  constructor(private readonly context: FakeContext) {}

  readonly schedule = (callback: () => void): number => {
    const handle = this.next++;
    this.pending.set(handle, callback);
    return handle;
  };

  readonly cancel = (handle: number): void => {
    this.pending.delete(handle);
  };

  get scheduled(): boolean {
    return this.pending.size > 0;
  }

  /** One frame at 60 Hz: advance the clock, then run what was waiting. */
  run(count = 1): void {
    for (let i = 0; i < count; i++) {
      const due = [...this.pending.values()];
      this.pending.clear();
      this.context.advance(1 / 60);
      for (const callback of due) callback();
    }
  }
}

function harness(ear: Object3D | null = null) {
  const context = new FakeContext();
  const frames = new Frames(context);
  const { documents } = testServices({ registries });
  const audition = new Audition({
    assets: clipsOf({ [CLIP]: { duration: DURATION } }, context).assets,
    schedule: frames.schedule,
    cancel: frames.cancel,
    content: () => documents.content(),
    ear: () => ear,
  });
  const voiceGain = () => assertDefined(context.gains[VOICE_GAIN], 'the voice’s own gain');
  return { context, frames, audition, documents, voiceGain, heard: () => audition.store.getState() };
}

/** A source of the clip in the document, with these fields over its defaults. */
function addSource(documents: DocumentsService, fields: Partial<AudioSourceComponent>) {
  const template = createAudioSourceEntity(CLIP);
  const [component] = template.components;
  if (component?.type !== 'audioSource') throw new Error('an audio source’s entity holds its source first');
  Object.assign(component, fields);
  return { entityId: addEntity(documents, template), component };
}

/** Lets the decode land. `play` answers before the clip has arrived, by design. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('the editor audition', () => {
  /*
   * The mixer builds its root before anything else, so the root — the node
   * `setMasterVolume` acts on, and the one that keeps the audition out of the
   * game's mix — is the first gain the context ever made.
   */
  const ROOT_GAIN = 0;

  it('carries a level set before anything had played', async () => {
    const { context, audition } = harness();
    // Which is the ordinary case, not an edge: the slider lives in a toolbar
    // that is there from the moment the window opens, and nothing is made to
    // turn down before the first audition.
    audition.setVolume(0.4);
    expect(context.gains).toHaveLength(0);

    audition.playClip(CLIP);
    await flush();

    expect(context.gains[ROOT_GAIN]?.gain.target).toBeCloseTo(0.4);
  });

  it('applies a level set mid-audition without restarting the voice', async () => {
    const { context, frames, audition, heard } = harness();
    audition.playClip(CLIP);
    await flush();
    frames.run(2);

    const sources = context.sources.length;
    audition.setVolume(0.25);

    expect(context.gains[ROOT_GAIN]?.gain.target).toBeCloseTo(0.25);
    expect(heard().state).toBe('playing');
    expect(context.sources).toHaveLength(sources);
  });

  /*
   * `setMasterVolume` clamps with `Math.max(0, v)`, and `Math.max(0, NaN)` is
   * `NaN`. A root gain at `NaN` silences everything while every comparison
   * against it answers `false` — the property that once made `spatialBlend: NaN`
   * so expensive to find. Refused at the boundary, as that one was.
   */
  it('refuses a level that is not a number', async () => {
    const { context, audition, heard } = harness();
    audition.playClip(CLIP);
    await flush();

    audition.setVolume(Number.NaN);

    expect(heard().volume).toBe(1);
    expect(context.gains[ROOT_GAIN]?.gain.target).toBe(1);
  });

  it('goes on advancing after a pause and a resume', async () => {
    const { frames, audition, heard } = harness();
    audition.playClip(CLIP);
    await flush();

    frames.run(2);
    expect(heard().state).toBe('playing');

    audition.pause();
    frames.run(1);
    expect(heard().state).toBe('paused');
    // The loop is allowed to stop while paused — there is nothing to advance.
    expect(frames.scheduled).toBe(false);

    audition.resume();
    // And it has to start again, which it did not: the audition stayed audible
    // and was never ticked, so it was never retired and never let go of its clip.
    expect(frames.scheduled).toBe(true);

    frames.run(1);
    expect(heard().state).toBe('playing');
  });

  it('retires the audition when the clip runs out, so the panel stops showing it', async () => {
    const { frames, audition, heard } = harness();
    audition.playClip(CLIP);
    await flush();

    frames.run(2);
    expect(heard().assetId).toBe(CLIP);

    // Four seconds of clip at sixty frames a second, and a little over.
    frames.run(DURATION * 60 + 5);
    expect(heard().state).toBe('stopped');
    // What a tile's button reads to start the clip or stop it. Left saying
    // `CLIP` for ever, it could never be started again.
    expect(heard().assetId).toBeNull();
  });

  it('is heard from the edit camera, from its first frame and as it flies', async () => {
    const camera = new Object3D();
    camera.position.set(10, 2, -3);
    const { context, frames, audition } = harness(camera);

    audition.playClip(CLIP);
    // Before the clip is even read: a source far off that began at full volume
    // and dropped would sound like a bug in the falloff.
    expect(context.ear.positionX.target).toBe(10);
    expect(context.ear.positionY.target).toBe(2);
    await flush();

    camera.position.x = 4;
    frames.run(1);
    expect(context.ear.positionX.target).toBe(4);
  });

  it('leaves the ear where the running game put it', async () => {
    const { context, frames, audition } = harness(null);
    pageAudio().placeEar([7, 0, 0], [0, 0, -1], [0, 1, 0]);

    audition.playClip(CLIP);
    await flush();
    frames.run(2);

    expect(context.ear.positionX.target).toBe(7);
  });

  it('says what it plays as it changes, and nothing in between', async () => {
    const { frames, audition } = harness();
    const said: string[] = [];
    audition.store.subscribe(({ state, assetId }) => void said.push(`${state} ${assetId}`));

    audition.playClip(CLIP);
    await flush();
    frames.run(30);
    audition.pause();
    audition.resume();
    frames.run(30);
    audition.stop();

    expect(said).toEqual([`playing ${CLIP}`, `paused ${CLIP}`, `playing ${CLIP}`, 'stopped null']);
  });

  it('follows the document while it plays, which is what makes a slider audible', async () => {
    const { frames, audition, documents, voiceGain } = harness();
    const { entityId, component } = addSource(documents, { volume: 1, spatialBlend: 0 });

    audition.playSource(entityId, component.id, component, null);
    await flush();
    frames.run(1);

    setComponentNestedField(documents, registries, createNotificationsService(), entityId, component.id, ['volume'], 0.25);
    frames.run(1);

    // The voice's own gain, which the mixer's six come before — the same index
    // convention `runtime/test/audio/voice.test.ts` names and for the same
    // reason: it is brittle, so it is written once rather than in each test.
    expect(voiceGain().gain.target).toBeCloseTo(0.25);
  });

  it('keeps a long fade-in through the frames that follow the document', async () => {
    // The check this replaces was on a list of things only an ear could settle:
    // "a two second fade-in has to sound like two seconds". It does not need an
    // ear. `follow` restates the component's volume once a frame so a slider is
    // audible while it is dragged, and restating a value used to cancel whatever
    // was scheduled on the gain — which is the fade. Sixty frames later the ramp
    // must still be the one `launch` wrote.
    const { frames, audition, documents, voiceGain } = harness();
    const { entityId, component } = addSource(documents, { spatialBlend: 0, fadeIn: 2, volume: 1 });

    audition.playSource(entityId, component.id, component, null);
    await flush();

    const { gain } = voiceGain();
    expect(gain.lastRamp).toEqual({ value: 1, time: 2 });

    frames.run(60);
    expect(gain.lastRamp).toEqual({ value: 1, time: 2 });
  });

  it('hands the clip back when the audition is stopped', async () => {
    const { frames, audition, voiceGain, heard } = harness();
    audition.playClip(CLIP);
    await flush();
    frames.run(1);

    audition.stop();
    expect(heard().state).toBe('stopped');
    expect(heard().assetId).toBeNull();
    // Taken apart rather than merely silenced. The disconnect and the release of
    // the decoded clip are the same step, so a graph still wired together is a
    // buffer nothing will ever collect.
    expect(voiceGain().disconnected).toBeGreaterThan(0);
  });
});
