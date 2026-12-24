import { createAudioListenerEntity } from '@three-studio/audio/core';
import type { AddMenuGroup } from '@three-studio/editor';

export const menu: AddMenuGroup = {
  id: 'audioListener',
  label: 'Audio',
  order: 4,
  entries: [
    // Rarely reached for, and worth having: without one the ear rides the
    // camera, which is right until the camera is not where the player is.
    { label: 'Audio Listener', create: () => createAudioListenerEntity() },
  ],
};
