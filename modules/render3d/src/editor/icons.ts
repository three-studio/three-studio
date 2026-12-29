import type { HierarchyIcon } from '@three-studio/editor';
import { Camera, Lightbulb } from 'lucide-react';

/**
 * After a prefab's instance, which is what its row is, and before a sound. A
 * mesh and a model have none: they draw the plain box, as most rows do.
 */
export const icons: readonly HierarchyIcon[] = [
  { id: 'light', icon: Lightbulb, order: 2 },
  { id: 'camera', icon: Camera, order: 3 },
];
