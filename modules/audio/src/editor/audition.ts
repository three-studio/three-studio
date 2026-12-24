import type { AudioSourceComponent } from '@three-studio/audio/core';
import { AudioEngine, EarPose, type PlayRequest, type Vec3Tuple, type VoiceHandle } from '@three-studio/audio/runtime';
import { findComponentById, type AssetId, type ComponentId, type EntityId, type SceneDoc } from '@three-studio/core';
import type { ReadonlyStore } from '@three-studio/editor';
import type { AssetCache } from '@three-studio/runtime';
import type { Object3D } from 'three/webgpu';
import { createStore } from 'zustand';

/**
 * What the audition needs from the window it is running in.
 *
 * The frames are a parameter because vitest runs under node, where
 * `requestAnimationFrame` is a type with no value behind it. Without the seam
 * this whole file is unreachable from a test — and it is the file the frame
 * loop lives in, which is where two of audio's bugs were.
 */
export interface AuditionOptions {
  /** The project's files, whose clips it plays. */
  assets: AssetCache;
  /** The document a component being auditioned is read from, as it changes: the active one. */
  content: () => SceneDoc;
  /** What it is heard from: the edit camera; `null` while a game runs, which places the ear itself, and with no view open. */
  ear: () => Object3D | null;
  /** Asks for the next frame, and answers with something `cancel` understands. */
  schedule?: (callback: () => void) => number;
  cancel?: (handle: number) => void;
}

/** What is auditioned, for what shows it: a slider, a tile's button, an open menu. */
export interface AuditionState {
  /** The clip heard, or held by a pause; `null` for none. */
  readonly assetId: AssetId | null;
  readonly state: 'stopped' | 'playing' | 'paused';
  /** From 0 to 1. The editor's own: neither Play nor a build hears of it. */
  readonly volume: number;
}

/**
 * What the editor plays when nothing is running.
 *
 * A second `AudioEngine` on the page's output beside play mode's, kept apart
 * from it by a root gain each. That separation is the whole requirement:
 * stopping the game must not stop an audition, and auditioning a clip must not
 * appear in the game's mix.
 *
 * One voice at a time, deliberately. Auditioning is a question — "what does this
 * sound like" — and two answers at once is not a better answer.
 */
export class Audition {
  private readonly state = createStore<AuditionState>(() => ({ assetId: null, state: 'stopped', volume: 1 }));
  /** Moved by the gestures below, and by a clip that starts or runs out. */
  readonly store: ReadonlyStore<AuditionState> = this.state;

  private readonly content: () => SceneDoc;
  private readonly ear: () => Object3D | null;
  private readonly schedule: (callback: () => void) => number;
  private readonly cancel: (handle: number) => void;

  private readonly engine: AudioEngine;
  private voice: VoiceHandle | null = null;
  private frame: number | null = null;
  /** What is being auditioned, when it came from a component rather than a clip. */
  private source: { entityId: EntityId; componentId: ComponentId; object: Object3D | null } | null = null;
  private readonly pose = new EarPose();

  constructor(options: AuditionOptions) {
    this.engine = new AudioEngine({ assets: options.assets });
    this.content = options.content;
    this.ear = options.ear;
    this.schedule = options.schedule ?? ((callback) => requestAnimationFrame(callback));
    this.cancel = options.cancel ?? ((handle) => cancelAnimationFrame(handle));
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
  setVolume(value: number): void {
    if (!Number.isFinite(value)) return;
    const volume = Math.min(1, Math.max(0, value));
    this.engine.setMasterVolume(volume);
    this.state.setState({ volume });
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
    this.voice?.stop(0);
    this.voice = this.engine.play(request);
    this.tick();
  }

  pause(): void {
    this.voice?.pause();
    this.publish();
  }

  resume(): void {
    this.voice?.resume();
    // And start the frame loop again, which `pause` let stop. Without this the
    // audition goes on being audible but is never advanced: it is never retired
    // when the clip ends, so its reference on the decoded buffer is held for the
    // life of the window, the store says `playing` for ever, and the sliders
    // stop being followed.
    this.tick();
  }

  stop(): void {
    this.voice?.stop(0);
    this.voice = null;
    this.source = null;
    this.engine.update();
    this.publish();
  }

  /**
   * A clip applied with new settings, or whose file changed: stopped if it is
   * the one auditioned, whose sound is the old one's. The next audition reads it
   * afresh, the project's cache having forgotten it.
   */
  forget(assetId: AssetId): void {
    if (this.voice?.assetId === assetId) this.stop();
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

  /** Says what the voice is at, when it moved: asked at each gesture, and once a frame while a clip plays. */
  private publish(): void {
    const heard = this.voice?.state;
    const state = heard === 'playing' || heard === 'paused' ? heard : 'stopped';
    const assetId = state === 'stopped' ? null : (this.voice?.assetId ?? null);
    const said = this.state.getState();
    if (said.state !== state || said.assetId !== assetId) this.state.setState({ state, assetId });
  }

  /**
   * Drives its own frame loop, and only while something is playing.
   *
   * Not hooked into the viewport's loop on purpose: an audition has to work
   * whether or not a viewport exists — the Project panel can be open with no
   * scene bound — and a loop that stops on its own costs nothing when idle.
   */
  private readonly tick = (): void => {
    if (this.frame !== null) this.cancel(this.frame);
    this.frame = null;
    this.follow();
    // The ear rides the edit camera, which is what makes the audition of a
    // source in space worth anything: fly toward it and it gets louder. From
    // the first frame, or a source far off would start at full volume and drop.
    const ear = this.ear();
    if (ear !== null) this.pose.place(ear);
    this.engine.update();
    this.publish();
    const state = this.voice?.state;
    if (state === 'playing' || state === 'pending') this.frame = this.schedule(this.tick);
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
