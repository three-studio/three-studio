import type { Disposable } from '@three-studio/core';
import type { AudioContextLike } from './AudioContextLike';

/**
 * A page's one audio output.
 *
 * One, and not one per thing that wants to make a sound: a browser caps how
 * many contexts a page may have — Chrome around six — and, far worse, each one
 * has to be started by its own user gesture. Two contexts means two chances to
 * be silent for a reason nothing reports. What plays on it is kept apart by a
 * gain node each instead: see `AudioEngine`.
 */
export interface PageAudio {
  /** The context, made now if nothing had asked yet; `null` where the page has no Web Audio. */
  open(): AudioContextLike | null;
}

/** By the page's global object, so that the module holds no output of its own, and a test's page has its own. */
const outputs = new WeakMap<object, PageAudio>();

export function pageAudio(): PageAudio {
  const found = outputs.get(globalThis);
  if (found !== undefined) return found;
  const made = browserOutput();
  outputs.set(globalThis, made);
  return made;
}

/** Stands `output` in for the page's until the result is disposed: a test's, since Node has no Web Audio. */
export function providePageAudio(output: PageAudio): Disposable {
  outputs.set(globalThis, output);
  return { dispose: () => void outputs.delete(globalThis) };
}

function browserOutput(): PageAudio {
  let context: AudioContextLike | null = null;
  return {
    open() {
      if (context === null && typeof AudioContext !== 'undefined') context = new AudioContext();
      return context;
    },
  };
}
