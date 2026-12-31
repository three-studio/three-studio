import { createAudioSourceEntity } from '@three-studio/audio/core';
import type { AddMenuGroup } from '@three-studio/editor';

export const menu: AddMenuGroup = {
  id: 'audioSource',
  label: 'Audio',
  order: 4,
  entries: [{ label: 'Audio Source', create: () => createAudioSourceEntity() }],
};
