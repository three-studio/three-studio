import type { Disposable } from '@three-studio/core';
import { onTestFinished, vi } from 'vitest';
import { AssetCache } from '../../src/assets/AssetCache';
import type { AudioContextLike } from '../../src/audio/AudioContextLike';
import { AudioEngine } from '../../src/audio/AudioEngine';
import { PageAudio, providePageAudio } from '../../src/audio/pageAudio';
import { builtInRegistries } from '../registries';
import { clipBytes, FakeContext, QuietContext } from './fakeContext';

/** A clip of the test's project, its sidecar's settings beside what its file would hold. */
export interface ClipSpec {
  channels?: number;
  length?: number;
  sampleRate?: number;
  duration?: number;
  /** The imported gain, as `AssetResolver.settings()` would report it. */
  gain?: number;
  forceMono?: boolean;
  loadMode?: 'decode' | 'stream';
  /** Whether a read of its file fails, for now. */
  unreadable?: boolean;
}

export interface Clips {
  /** The project's files, as a world and an engine are handed them. */
  readonly assets: AssetCache;
  /** Each file read, in order: the id of its clip. */
  readonly loads: string[];
  /** What the page's console was told. */
  readonly said: string[];
}

/** A project made of clip specs, until the test finishes: see `serveClips`. */
export function clipsOf(clips: Record<string, ClipSpec>, context: AudioContextLike | null): Clips {
  const { dispose, ...served } = serveClips(clips, context);
  onTestFinished(dispose);
  return served;
}

/**
 * A project made of clip specs, their files answered by a `fetch` of the
 * test's and decoded by `context`, the page's output until it is disposed:
 * `null` for a page with no Web Audio.
 *
 * An id that is not in `clips` is a missing asset, which is the same thing the
 * real resolver says by returning `null`.
 */
export function serveClips(clips: Record<string, ClipSpec>, context: AudioContextLike | null): Clips & Disposable {
  const loads: string[] = [];
  const said: string[] = [];
  const page = providePageAudio(new PageAudio(() => context, new EventTarget()));
  const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const assetId = String(url).replace('asset://', '');
    loads.push(assetId);
    const spec = clips[assetId];
    if (spec === undefined || spec.unreadable === true) return new Response(null, { status: 404 });
    return new Response(clipBytes(spec));
  });
  const warned = vi.spyOn(console, 'warn').mockImplementation((...line) => void said.push(line.map(String).join(' ')));
  const assets = new AssetCache(builtInRegistries(), {
    resolver: {
      url: (assetId) => (assetId in clips ? `asset://${assetId}` : null),
      settings: (assetId) => {
        const spec = clips[assetId];
        if (!spec) return null;
        const { loadMode = 'decode', gain = 1, forceMono = false } = spec;
        return { kind: 'audio', loadMode, gain, forceMono, facts: null };
      },
    },
    idleBudgetBytes: 0,
  });
  return {
    assets,
    loads,
    said,
    dispose: () => {
      page.dispose();
      fetched.mockRestore();
      warned.mockRestore();
    },
  };
}

/** The page's output on `context`, until the test finishes; opened by whoever sounds first, or by the test. */
export function pageOn(context: AudioContextLike): PageAudio {
  const output = new PageAudio(() => context, new EventTarget());
  onTestFinished(providePageAudio(output).dispose);
  return output;
}

export interface Rig extends Clips {
  readonly context: FakeContext;
  readonly engine: AudioEngine;
  /** What the engine tells its host: a world's warnings. */
  readonly warnings: string[];
}

/** An engine on the fake context, the page's output, in a project made of clip specs. */
export function rig(
  clips: Record<string, ClipSpec> = { step: { duration: 1 } },
  options: {
    maxVoices?: number;
    /** A context that records nothing: see `QuietContext`. */
    quiet?: boolean;
  } = {},
): Rig {
  const context = options.quiet ? new QuietContext() : new FakeContext();
  const project = clipsOf(clips, context);
  const warnings: string[] = [];
  const engine = new AudioEngine({
    assets: project.assets,
    maxVoices: options.maxVoices,
    onWarning: (message) => warnings.push(message),
  });
  return { ...project, context, engine, warnings };
}

/**
 * Lets every pending microtask run.
 *
 * `play()` answers before the clip is decoded — deliberately, so a caller always
 * has something to stop — so a test that wants to see the nodes has to let the
 * decode land first.
 */
export function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
