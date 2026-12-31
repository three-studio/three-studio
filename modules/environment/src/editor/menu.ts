import { createEntity } from '@three-studio/core';
import type { AddMenuGroup } from '@three-studio/editor';
import { environmentLightType, fogType, skyType } from '@three-studio/environment/core';

/** One submenu for the three, which whatever else surrounds a scene joins by its label, as water does. */
export const menus: readonly AddMenuGroup[] = [skyType, environmentLightType, fogType].map(({ id, label, create }) => ({
  id,
  label: 'Environment',
  order: 5,
  entries: [{ label, create: () => createEntity(label, [create()]) }],
}));
