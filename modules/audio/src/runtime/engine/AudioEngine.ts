import type { AssetId } from '@three-studio/core';
import type { AssetCache } from '@three-studio/runtime';
import { pageAudio } from '../pageAudio';
import { AudioMixer } from './AudioMixer';
import { EngineClock } from './EngineClock';
import { Voice } from './Voice';
import { DEFAULT_MAX_VOICES, VoicePool } from './VoicePool';
import { failedVoice, type PlayRequest, type VoiceHandle } from './playback';

export interface AudioEngineOptions {
  /**
   * The project's files, its clips among them, shared with everything else that
   * plays them: a sound the last scene used is still decoded when the next one
   * asks for it, and an audition's when the game does.
   */
  assets: AssetCache;
  maxVoices?: number | undefined;
  onWarning?: (message: string) => void;
}

/**
 * What one thing plays: its mixer and its voices, on the page's output, which
 * its first play opens. Made with none open, so every game has one.
 *
 * One instance per root: the editor's audition has one, and so does each world
 * in Play. They share the page's one output, and neither can hear the other.
 */
export class AudioEngine {
  readonly mixer = new AudioMixer();

  private readonly assets: AssetCache;
  private readonly pool: VoicePool;
  private readonly clock = new EngineClock();
  private readonly onWarning: (message: string) => void;
  private nextId = 1;
  private disposed = false;

  constructor(options: AudioEngineOptions) {
    this.assets = options.assets;
    this.onWarning = options.onWarning ?? (() => {});
    this.pool = new VoicePool(options.maxVoices ?? DEFAULT_MAX_VOICES);
  }

  /**
   * Starts a sound, and answers before it has loaded.
   *
   * The handle is usable immediately — `stop()` on a voice that is still
   * decoding cancels it. The alternative, a `Promise<VoiceHandle>`, would make
   * every caller await something that is synchronous from the second play
   * onwards, and would put a microtask between pulling a trigger and the sound.
   *
   * A refusal comes back as a handle in `'failed'`, never as `null`: a caller
   * that has to null-check every play writes the check once and then forgets it
   * somewhere it mattered.
   */
  play(request: PlayRequest): VoiceHandle {
    const id = this.nextId++;
    const { assetId } = request;
    if (this.disposed) return failedVoice(id, assetId);

    if (assetId === null) {
      // Not a warning. A source with no clip yet is the normal state of one that
      // was just added, and warning per frame about an empty field is noise.
      return failedVoice(id, assetId);
    }

    // Asked first, and so before a voice is stopped to make room for it.
    if (!this.assets.knows(assetId)) {
      this.onWarning(`No audio asset ${assetId} in this project; the sound will not play.`);
      return failedVoice(id, assetId);
    }
    // Asked before anything is allocated: a refused sound must cost nothing at
    // all, which is the whole reason the pool answers a question instead of
    // being handed a voice to reject.
    if (!this.pool.admit(request.priority ?? 128)) return failedVoice(id, assetId);
    // No Web Audio at all: a game is silent there rather than broken.
    const context = pageAudio().open();
    if (context === null) return failedVoice(id, assetId);

    const voice = new Voice(
      id,
      context,
      this.clock,
      this.mixer,
      this.assets,
      { ...request, assetId },
      this.assetGain(assetId),
    );
    this.pool.add(voice);
    return voice;
  }

  stopAll(fadeOut = 0): void {
    this.pool.stopAll(fadeOut);
  }

  setMasterVolume(volume: number): void {
    this.mixer.setMasterVolume(volume);
  }

  setMasterMute(mute: boolean): void {
    this.mixer.setMasterMute(mute);
  }

  /** Retires the voices that are over. Called once per displayed frame. */
  update(): void {
    if (!this.disposed) this.pool.tick(this.clock.now);
  }

  /**
   * Holds everything this engine plays where it is, or lets it go on from there,
   * without touching the context.
   *
   * Its own clock and root gain, and not `context.suspend()`, because the
   * context is shared: suspending it for a backgrounded game would also stop
   * the editor's preview.
   */
  setSuspended(suspended: boolean): void {
    if (suspended === this.clock.suspended) return;
    // Its own flag on the mixer, not the master mute: a game that muted itself
    // must still be muted when the tab comes back.
    this.mixer.setSuspended(suspended);
    this.clock.setSuspended(suspended);
    this.pool.setSuspended(suspended);
  }

  /** Every voice the pool holds, for a debugger and for tests. */
  get voices(): readonly VoiceHandle[] {
    return this.pool.live;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pool.stopAll(0);
    this.mixer.dispose();
  }

  private assetGain(assetId: AssetId): number {
    const settings = this.assets.resolver.settings?.(assetId);
    return settings?.kind === 'audio' ? settings.gain : 1;
  }
}
