import { describe, expect, it, vi } from 'vitest';
import type { Vec3Tuple } from '../src/runtime/engine/playback';
import { PageAudio } from '../src/runtime/pageAudio';
import { FakeContext, LegacyFakeListener } from './fakeContext';

/*
 * A page's one output: nothing until something sounds, one ear, and a browser
 * that holds it back until a gesture, whichever it is. A page the editor
 * restarted skips the Play screen, so the Play button cannot be the one gesture
 * that starts the sound.
 */

const AHEAD: Vec3Tuple = [0, 0, -1];
const UP: Vec3Tuple = [0, 1, 0];

/** An output over a fake context, on a page of its own to make gestures on. */
function page(context = new FakeContext()) {
  const window = new EventTarget();
  const make = vi.fn(() => context);
  return { output: new PageAudio(make, window), context, make, window };
}

describe('the page`s output', () => {
  it('is made by the first to open it, once, and is nothing before', () => {
    const { output, context, make } = page();
    expect(output.opened).toBeNull();
    expect(make).not.toHaveBeenCalled();

    expect(output.open()).toBe(context);
    expect(output.open()).toBe(context);
    expect(output.opened).toBe(context);
    expect(make).toHaveBeenCalledTimes(1);
  });

  it('is nothing where the page has no Web Audio', () => {
    const output = new PageAudio(() => null, new EventTarget());
    expect(output.open()).toBeNull();
    expect(output.opened).toBeNull();
    expect(() => output.placeEar([1, 2, 3], AHEAD, UP)).not.toThrow();
  });
});

describe('the ear', () => {
  it('is placed through the parameter form when the browser has one', () => {
    const { output, context } = page();
    output.open();
    output.placeEar([1, 2, 3], [0, 0, 1], UP);

    expect(context.ear.positionX.target).toBe(1);
    expect(context.ear.positionZ.target).toBe(3);
    expect(context.ear.forwardZ.target).toBe(1);
    expect(context.ear.upY.target).toBe(1);
  });

  it('falls back to the deprecated setters, the fork three carries too', () => {
    const { output, context } = page();
    const legacy = new LegacyFakeListener();
    context.listener = legacy;
    output.open();
    output.placeEar([4, 5, 6], AHEAD, UP);

    expect(legacy.position).toEqual([4, 5, 6]);
    expect(legacy.orientation).toEqual([0, 0, -1, 0, 1, 0]);
  });

  it('writes nothing for one that has not moved', () => {
    const { output, context } = page();
    output.open();
    output.placeEar([1, 2, 3], AHEAD, UP);
    const written = context.ear.positionX.schedule.length;

    output.placeEar([1, 2, 3], [...AHEAD], [...UP]);
    expect(context.ear.positionX.schedule).toHaveLength(written);

    // Turned where it stands is moved.
    output.placeEar([1, 2, 3], [1, 0, 0], UP);
    expect(context.ear.forwardX.target).toBe(1);
  });

  it('hears the first sound from where it was placed before anything had opened', () => {
    const { output, context } = page();
    output.placeEar([10, 2, -3], AHEAD, UP);
    output.open();

    expect(context.ear.positionX.target).toBe(10);
    expect(context.ear.positionZ.target).toBe(-3);
  });

  it('goes back to one who did not move, after another took it elsewhere', () => {
    // The edit camera, a game, the edit camera again: when each engine
    // remembered where it had put the ear, an audition after a game wrote
    // nothing, and was heard from where the game had left it.
    const { output, context } = page();
    output.open();
    output.placeEar([1, 0, 0], AHEAD, UP);
    output.placeEar([50, 0, 0], AHEAD, UP);
    output.placeEar([1, 0, 0], AHEAD, UP);

    expect(context.ear.positionX.target).toBe(1);
  });
});

describe('a gesture', () => {
  /** An output a browser holds back, opened. */
  function heldBack() {
    const made = page();
    made.context.state = 'suspended';
    made.output.open();
    return made;
  }

  it('starts the output on the events a browser counts as one, and on no other', () => {
    for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown']) {
      const { context, window } = heldBack();
      window.dispatchEvent(new Event('pointermove'));
      expect(context.resumed).toBe(0);

      window.dispatchEvent(new Event(type));
      expect(context.state, type).toBe('running');
    }
  });

  it('does nothing while it runs', () => {
    const { context, window } = heldBack();
    window.dispatchEvent(new Event('pointerdown'));
    window.dispatchEvent(new Event('pointerup'));
    window.dispatchEvent(new Event('keydown'));

    expect(context.resumed).toBe(1);
  });

  it('starts it again after iOS interrupted it', () => {
    const { context, window } = heldBack();
    window.dispatchEvent(new Event('touchend'));
    // Not `'suspended'`. A phone call, Siri or the ringer switch puts a context
    // here, and code that only tests for `'suspended'` leaves the device silent
    // for the rest of the session.
    context.state = 'interrupted';
    window.dispatchEvent(new Event('touchend'));

    expect(context.state).toBe('running');
  });

  it('that does not start it is said, and the next one tries again', async () => {
    const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { context, window } = heldBack();
    const refused = vi.spyOn(context, 'resume').mockRejectedValueOnce(new Error('user gesture required'));

    window.dispatchEvent(new Event('pointerdown'));
    await vi.waitFor(() => expect(said).toHaveBeenCalledTimes(1));
    expect(String(said.mock.calls[0]?.[0])).toContain('could not be started');

    window.dispatchEvent(new Event('pointerup'));
    expect(refused).toHaveBeenCalledTimes(2);
    expect(context.state).toBe('running');
    said.mockRestore();
  });
});
