import type { Disposable } from '@three-studio/core';
import { isStopped, type AudioContextLike } from './engine/AudioContextLike';
import { rampTo } from './engine/param';
import type { Vec3Tuple } from './engine/playback';

/*
 * The events a browser counts as the user's activation, which an
 * `AudioContext` needs to start: a key pressed, a mouse button pressed, a
 * finger lifted. Never a move, nor the start of a touch, which may yet turn
 * out to be a scroll.
 */
const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'keydown'] as const;

/**
 * A page's one audio output, opened by its first sound: the context everything
 * plays on, and the ear, of which a context has one.
 *
 * One, and not one per thing that wants to make a sound: a browser caps how
 * many contexts a page may have — Chrome around six — and, far worse, each one
 * has to be started by its own user gesture. Two contexts means two chances to
 * be silent for a reason nothing reports. What plays on it is kept apart by a
 * gain node each instead: see `AudioEngine`.
 *
 * Opened by the first clip read or the first play, since a page's first context
 * takes a tenth of a second to make, which a game with no sound must not pay.
 * Never closed: it is the page's, whatever game or audition opened it.
 */
export class PageAudio {
  private context: AudioContextLike | null = null;
  /** Where the ear is and how it faces: as Web Audio's own begins, until it is placed. */
  private readonly position: Triple = [0, 0, 0];
  private readonly forward: Triple = [0, 0, -1];
  private readonly up: Triple = [0, 1, 0];

  constructor(
    /** Makes the page's context; `null` where there is no Web Audio. */
    private readonly make: () => AudioContextLike | null,
    /** Where the page hears the person: its window. */
    private readonly gestures: EventTarget,
  ) {}

  /** The context once something opened it: what a frame reads. */
  get opened(): AudioContextLike | null {
    return this.context;
  }

  /** The context, opened now if nothing had; `null` where the page has no Web Audio. */
  open(): AudioContextLike | null {
    if (this.context !== null) return this.context;
    const context = this.make();
    if (context === null) return null;
    this.context = context;
    this.writeEar(context);
    // A browser starts no context on its own, and a silent game says nothing of
    // why. On any gesture rather than on a Play button: a page the editor
    // restarted starts without one, and its sound waits for the first touch,
    // wherever it lands. Capturing, so that a game that stops an event from
    // propagating still lets this one through. And for as long as the page
    // lives: a phone call stops a context that was running, which the next
    // touch starts again.
    for (const type of GESTURES) {
      this.gestures.addEventListener(type, () => void this.start(context), { capture: true });
    }
    return context;
  }

  /**
   * Places the ear; one that has not moved writes nothing. Remembered here and
   * not by whoever places it: an engine that remembered for itself wrote
   * nothing for an edit camera that had not moved since before a game, and its
   * audition was heard from where the game had left the ear.
   */
  placeEar(position: Vec3Tuple, forward: Vec3Tuple, up: Vec3Tuple): void {
    const placed = moved(this.position, position);
    const turned = moved(this.forward, forward);
    const tilted = moved(this.up, up);
    if (this.context !== null && (placed || turned || tilted)) this.writeEar(this.context);
  }

  /**
   * Two generations of the same API, as in three: the parameter form when the
   * browser has it, the deprecated setters otherwise. The ramp is what keeps a
   * moving listener from stepping its own interpolation once a frame.
   */
  private writeEar(context: AudioContextLike): void {
    const { position, forward, up } = this;
    const listener = context.listener;
    const now = context.currentTime;

    if (listener.positionX && listener.forwardX && listener.upX) {
      rampTo(listener.positionX, position[0], now);
      if (listener.positionY) rampTo(listener.positionY, position[1], now);
      if (listener.positionZ) rampTo(listener.positionZ, position[2], now);
      rampTo(listener.forwardX, forward[0], now);
      if (listener.forwardY) rampTo(listener.forwardY, forward[1], now);
      if (listener.forwardZ) rampTo(listener.forwardZ, forward[2], now);
      rampTo(listener.upX, up[0], now);
      if (listener.upY) rampTo(listener.upY, up[1], now);
      if (listener.upZ) rampTo(listener.upZ, up[2], now);
      return;
    }

    listener.setPosition?.(position[0], position[1], position[2]);
    listener.setOrientation?.(forward[0], forward[1], forward[2], up[0], up[1], up[2]);
  }

  private async start(context: AudioContextLike): Promise<void> {
    if (!isStopped(context.state)) return;
    try {
      await context.resume();
    } catch (cause) {
      console.warn('[audio] the output could not be started', cause);
    }
  }
}

/** By the page's global object, so that the module holds no output of its own, and a test's page has its own. */
const outputs = new WeakMap<object, PageAudio>();

export function pageAudio(): PageAudio {
  const found = outputs.get(globalThis);
  if (found !== undefined) return found;
  const made = new PageAudio(() => (typeof AudioContext === 'undefined' ? null : new AudioContext()), globalThis);
  outputs.set(globalThis, made);
  return made;
}

/** Stands `output` in for the page's until the result is disposed: a test's, since Node has no Web Audio. */
export function providePageAudio(output: PageAudio): Disposable {
  outputs.set(globalThis, output);
  return { dispose: () => void outputs.delete(globalThis) };
}

type Triple = [number, number, number];

/**
 * Writes `from` over `into`, and says whether that changed anything. Indexed,
 * where destructuring made an iterator of each tuple, every frame.
 */
function moved(into: Triple, from: Vec3Tuple): boolean {
  if (into[0] === from[0] && into[1] === from[1] && into[2] === from[2]) return false;
  into[0] = from[0];
  into[1] = from[1];
  into[2] = from[2];
  return true;
}
