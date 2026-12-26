import { fixedId } from '@three-studio/core';
import type { ToolbarItem } from '@three-studio/editor';
import { FilePlus2 } from 'lucide-react';
import { newScript } from './commands';

/** Beside what else makes an asset, right after a folder. */
export const toolbarItem: ToolbarItem = {
  id: fixedId('toolbarItem', 'scripting.newScript'),
  place: 'project.create',
  order: 20,
  show: { command: newScript.id, icon: FilePlus2 },
};
