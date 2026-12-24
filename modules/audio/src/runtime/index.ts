import { combineDisposables, type Disposable } from '@three-studio/core';
import type { RuntimeRegistries } from '@three-studio/runtime';
import { audioOf } from './audioOf';
import { audioListenerBehaviour, audioSourceBehaviour, EarPose, playRequestFor } from './behaviours';
import { clipLoader } from './loader';
import { audioScriptMembers } from './scriptMembers';
import { audioSubsystem } from './subsystem';

/* Audio, the runtime part: how clips load, what a world plays, and `this.audio` for scripts. */

/** Registers audio's loader, behaviours, subsystem and script members. Disposing takes them out again. */
export function activate(registries: RuntimeRegistries): Disposable {
  return combineDisposables([
    registries.assetLoaders.register(clipLoader),
    registries.behaviours.register(audioSourceBehaviour),
    registries.behaviours.register(audioListenerBehaviour),
    registries.subsystems.register(audioSubsystem),
    registries.scriptMembers.register(audioScriptMembers),
  ]);
}

export { audioOf, clipLoader, EarPose, playRequestFor };
export { AudioEngine } from './engine/AudioEngine';
export type { AudioBufferLike } from './engine/AudioContextLike';
export type { PlayRequest, VoiceHandle } from './engine/playback';
