import type {
  AssetId,
  AudioSourceComponent,
  ComponentId,
  EntityId,
} from '@three-studio/core';
import {
  AudioEngine,
  type AssetCache,
  type AudioContextLike,
  type PlayRequest,
  type Vec3Tuple,
  type VoiceHandle,
} from '@three-studio/runtime';
import type { Object3D } from 'three/webgpu';
import { findComponentById, type SceneDoc } from '@three-studio/core';

/**
 * What the audition needs from the window it is running in.
 *
 * Every one of these is a parameter for the same reason as the context:
 * vitest runs under node, where `AudioContext` and `requestAnimationFrame` are
 * types with no values behind them. Without the seam this whole file is
 * unreachable from a test — and it is the file the frame loop lives in, which is
 * where two of audio's bugs were.
 */
export interface AudioPreviewOptions {
  /** `null` where the window has no Web Audio, which the audition tolerates. */
  context: () => AudioContextLike | null;
  /** The project's files, whose clips it plays. */
  assets: AssetCache;
  /** The document a component being auditioned is read from, as it changes: the active one. */
  content: () => SceneDoc;
  /** Asks for the next frame, and answers with something `cancel` understands. */
  schedule?: (callback: () => void) => number;
  cancel?: (handle: number) => void;
}

/**
 * What the editor plays when nothing is running.
 *
 * A second `AudioEngine` on the same context as play mode, kept apart from it
 * by a root gain each. That separation is the whole requirement: stopping the
 * game must not stop an audition, and auditioning a clip must not appear in the
 * game's mix.
 *
 * One voice at a time, deliberately. Auditioning is a question — "what does this
 * sound like" — and two answers at once is not a better answer.
 */
export class AudioPreview {
  private readonly context: () => AudioContextLike | null;
  private readonly assets: AssetCache;
  private readonly content: () => SceneDoc;
  private readonly schedule: (callback: () => void) => number;
  private readonly cancel: (handle: number) => void;

  private engine: AudioEngine | null = null;
  private voice: VoiceHandle | null = null;
  private frame: number | null = null;
  /** What is being auditioned, when it came from a component rather than a clip. */
  private source: { entityId: EntityId; componentId: ComponentId; object: Object3D | null } | null = null;
  /** Where the ear last was, for an engine that does not exist yet. */
  private pose: [Vec3Tuple, Vec3Tuple, Vec3Tuple] | null = null;
  /** How loud auditions are, for an engine that does not exist yet either. */
  private level = 1;

  constructor(options: AudioPreviewOptions) {
    this.context = options.context;
    this.assets = options.assets;
    this.content = options.content;
    this.schedule = options.schedule ?? ((callback) => requestAnimationFrame(callback));
    this.cancel = options.cancel ?? ((handle) => cancelAnimationFrame(handle));
  }

  get playing(): boolean {
    return this.voice?.state === 'playing';
  }

  get paused(): boolean {
    return this.voice?.state === 'paused';
  }

  /**
   * How loud the editor auditions, and only the editor.
   *
   * Its own level and not the game's, and that is the whole point: two engines
   * on one context, a gain node each, so turning auditions down while working
   * cannot follow the project into play mode or into a build.
   *
   * Non-finite refused at the boundary rather than passed on. `setMasterVolume`
   * clamps with `Math.max(0, v)`, and `Math.max(0, NaN)` is `NaN` — which then
   * silences everything with nothing to show for it, because every comparison
   * against it answers `false`. The same argument `setComponentNestedField`
   * makes about the document, applied to a value that never reaches the file.
   */
  get volume(): number {
    return this.level;
  }

  set volume(value: number) {
    if (!Number.isFinite(value)) return;
    this.level = Math.min(1, Math.max(0, value));
    this.engine?.setMasterVolume(this.level);
  }

  /** The asset currently being auditioned, so a UI can light the right row. */
  get assetId(): AssetId | null {
    const state = this.voice?.state;
    // `null` is the voice of a source with no clip, which is never playing.
    return state === 'playing' || state === 'paused' ? (this.voice?.assetId ?? null) : null;
  }

  /** A clip on its own, flat, at full volume — the Project panel's audition. */
  playClip(assetId: AssetId): void {
    this.source = null;
    this.play({ assetId, volume: 1 });
  }

  /**
   * A source component as it is authored, at the place its entity sits.
   *
   * Reading the world matrix rather than the document's transform, because a
   * child entity's position in the document is relative to its parent and the
   * panner wants the world. `object` is `null` for an entity nothing has bound
   * yet, and then the audition is flat — which is honest: there is no "there"
   * to place it at.
   *
   * The ids are kept, not the component: the frame loop re-reads the document,
   * so dragging Volume or 2D ↔ 3D is heard while the drag is happening. A
   * preview that only played the values as they were when Play was pressed
   * would answer a question nobody asked.
   */
  playSource(
    entityId: EntityId,
    componentId: ComponentId,
    component: AudioSourceComponent,
    object: Object3D | null,
  ): void {
    this.source = { entityId, componentId, object };
    this.play(previewRequest(component, object));
  }

  play(request: PlayRequest): void {
    const engine = this.ensure();
    if (engine === null) return;
    this.voice?.stop(0);
    // The click that reached this method is the user gesture, and the only
    // moment a browser will start a suspended context.
    void engine.unlock();
    this.voice = engine.play(request);
    this.tick();
  }

  pause(): void {
    this.voice?.pause();
  }

  resume(): void {
    void this.engine?.unlock();
    this.voice?.resume();
    // And start the frame loop again, which `pause` let stop. Without this the
    // audition goes on being audible but is never advanced: it is never retired
    // when the clip ends, so its reference on the decoded buffer is held for the
    // life of the window, `playing` stays true and the Project panel's audition
    // button stays inverted for ever, and the sliders stop being followed.
    this.tick();
  }

  stop(): void {
    this.voice?.stop(0);
    this.voice = null;
    this.source = null;
    this.engine?.update();
  }

  /**
   * A clip applied with new settings, or whose file changed: stopped if it is
   * the one playing, whose sound is the old one's. The next audition reads it
   * afresh, the project's cache having forgotten it.
   */
  forget(assetId: AssetId): void {
    if (this.assetId === assetId) this.stop();
  }

  /**
   * Re-reads the component being auditioned and pushes what changed.
   *
   * Volume, pitch and the whole spatial block; not the clip, not `loop`, not
   * the offset — those are decisions taken when a voice starts, and changing
   * them mid-audition would mean restarting it, which is a jarring answer to
   * moving a slider.
   *
   * Every value is handed over on every frame, unconditionally, and that is only
   * safe because `Voice` ignores a value that has not moved. It did not always:
   * `setVolume` cancels whatever is scheduled on the gain, so restating the same
   * number once a frame turned a two second fade-in into a twenty millisecond
   * one on the frame after it started.
   */
  private follow(): void {
    const held = this.source;
    const voice = this.voice;
    if (held === null || voice === null || voice.state !== 'playing') return;

    const found = findComponentById(this.content(), held.entityId, held.componentId);
    if (found?.type !== 'audioSource') return;

    voice.setVolume(found.mute ? 0 : found.volume);
    voice.setPitch(found.pitch, found.detune);
    voice.setSpatial(previewRequest(found, held.object).spatial ?? null);
  }

  /** Places the ear on the editor camera, so flying around is audible. */
  setListener(position: Vec3Tuple, forward: Vec3Tuple, up: Vec3Tuple): void {
    // Kept even with no engine yet, because that is the common case: the
    // viewport has been calling this since the window opened and the engine is
    // only built on the first audition. `ensure` replays it.
    this.pose = [position, forward, up];
    this.engine?.setListener(position, forward, up);
  }

  private ensure(): AudioEngine | null {
    if (this.engine !== null) return this.engine;
    const context = this.context();
    if (context === null) return null;
    this.engine = new AudioEngine({ context, assets: this.assets });
    // The ear goes where the camera already is, before the first sound rather
    // than on the frame after it. The viewport calls `setListener` every frame,
    // but the engine did not exist for any of them: a positional source twenty
    // metres away therefore started at full volume and dropped, which sounds
    // exactly like a bug in the falloff.
    if (this.pose) this.engine.setListener(...this.pose);
    // And the level for the same reason: the slider is in a toolbar that exists
    // from the moment the window opens, and the engine is only built on the
    // first audition. Without this, turning auditions down and then playing one
    // plays it at full volume.
    this.engine.setMasterVolume(this.level);
    return this.engine;
  }

  /**
   * Drives its own frame loop, and only while something is playing.
   *
   * Not hooked into the viewport's loop on purpose: an audition has to work
   * whether or not a viewport exists — the Project panel can be open with no
   * scene bound — and a loop that stops on its own costs nothing when idle.
   */
  private tick = (): void => {
    if (this.frame !== null) this.cancel(this.frame);
    this.frame = null;
    this.follow();
    this.engine?.update();
    if (this.voice === null) return;
    const state = this.voice.state;
    if (state !== 'playing' && state !== 'pending') return;
    this.frame = this.schedule(this.tick);
  };
}

function previewRequest(component: AudioSourceComponent, object: Object3D | null): PlayRequest {
  const spatial =
    component.spatialBlend > 0 && object !== null
      ? {
          blend: component.spatialBlend,
          distanceModel: component.distanceModel,
          refDistance: component.refDistance,
          maxDistance: component.maxDistance,
          rolloffFactor: component.rolloffFactor,
          coneInnerAngle: component.coneInnerAngle,
          coneOuterAngle: component.coneOuterAngle,
          coneOuterGain: component.coneOuterGain,
          ...worldPose(object),
        }
      : null;

  return {
    assetId: component.assetId,
    bus: component.bus,
    volume: component.mute ? 0 : component.volume,
    pitch: component.pitch,
    detune: component.detune,
    loop: component.loop,
    startOffset: component.startOffset,
    delay: component.delay,
    fadeIn: component.fadeIn,
    priority: component.priority,
    spatial,
  };
}

/** −Z is forward, the same convention the runtime behaviour and the gizmo use. */
function worldPose(object: Object3D): { position: Vec3Tuple; forward: Vec3Tuple } {
  object.updateWorldMatrix(true, false);
  const e = object.matrixWorld.elements;
  const fx = -(e[8] ?? 0);
  const fy = -(e[9] ?? 0);
  const fz = -(e[10] ?? 1);
  const length = Math.hypot(fx, fy, fz) || 1;
  return {
    position: [e[12] ?? 0, e[13] ?? 0, e[14] ?? 0],
    forward: [fx / length, fy / length, fz / length],
  };
}
