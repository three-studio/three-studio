import { createEntity } from '@three-studio/core';
import type { AddMenuGroup } from '@three-studio/editor';
import { particleEmitterType } from '@three-studio/particles/core';

/**
 * A submenu for one entry, for the reason Water's is one: this is where the
 * things that are an *effect* rather than an object will go — trails and decals
 * are the obvious next two — and moving Particles in later would move it out
 * from under whatever muscle memory it had built by then.
 */
export const menu: AddMenuGroup = {
  id: 'particleEmitter',
  label: 'Effects',
  order: 6,
  entries: [{ label: 'Particles', create: () => createEntity('Particles', [particleEmitterType.create()]) }],
};
