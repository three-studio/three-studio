import { fixedId } from '@three-studio/core';
import type { ToolbarItem } from '@three-studio/editor';
import { Atom, Box } from 'lucide-react';
import { newMaterial, toggleDebug } from './commands';

export const toolbarItems: readonly ToolbarItem[] = [
  {
    id: fixedId('toolbarItem', 'physics.debug'),
    place: 'play.view',
    order: 10,
    // The Collider's icon, on the solver's view of the colliders.
    show: {
      command: toggleDebug.id,
      icon: Box,
      hint: 'Colliders, bodies and joints over the game, as the physics solver holds them',
    },
  },
  {
    id: fixedId('toolbarItem', 'physics.newMaterial'),
    place: 'project.create',
    order: 30,
    show: { command: newMaterial.id, icon: Atom },
  },
];
