import { createEntity, type EntityTemplate } from '@three-studio/core';
import { audioListenerType } from './index';

export function createAudioListenerEntity(): EntityTemplate {
  return createEntity('Audio Listener', [audioListenerType.create()]);
}
