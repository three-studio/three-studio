import { combineDisposables, type CoreRegistries, type Disposable } from '@three-studio/core';
import { audioListenerType } from './audioListener';
import type { AudioListenerComponent } from './audioListener/schema';
import { audioSourceType } from './audioSource';
import type { AudioSourceComponent } from './audioSource/schema';
import { AudioImporter } from './importer';
import { audioKind } from './kind';

/* Audio, the core part: a sound a scene plays, what it is heard through, and the clips of a project. */

declare module '@three-studio/core' {
  interface ComponentTypes {
    audioSource: AudioSourceComponent;
    audioListener: AudioListenerComponent;
  }
}

/** Registers audio's component types, its asset kind and its importer. Disposing takes them out again. */
export function activate(registries: CoreRegistries): Disposable {
  return combineDisposables([
    registries.components.register(audioSourceType),
    registries.components.register(audioListenerType),
    registries.assetKinds.register(audioKind),
    registries.importers.register(new AudioImporter()),
  ]);
}

export { audioListenerType, audioSourceType };
export { createAudioListenerEntity } from './audioListener/defaults';
export type { AudioListenerComponent };
export { createAudioSourceEntity } from './audioSource/defaults';
export { AUDIO_BUSES } from './audioSource/schema';
export type { AudioBus, AudioSourceComponent, DistanceModel } from './audioSource/schema';
export { audioKind };
export type { AudioSettings, ClipFacts } from './kind';
