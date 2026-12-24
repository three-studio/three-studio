import { Boxes, Camera, Lightbulb, Waves } from 'lucide-react';
import type { HierarchyIcon } from './registry';

/**
 * The kernel's Hierarchy icons, by rank.
 *
 * One list for the kernel's types rather than a file in each type's folder,
 * because what it says is the ranking: read together, the lines are the order
 * a row's icon is decided in. A type that is not here does not decide — a
 * mesh, a model, a collider, a script — and draws the plain box.
 */
export const HIERARCHY_ICONS: readonly HierarchyIcon[] = [
  { id: 'prefabInstance', icon: Boxes, order: 1 },
  { id: 'light', icon: Lightbulb, order: 2 },
  { id: 'camera', icon: Camera, order: 3 },
  // Last of the kernel's and still ahead of the fall-through: a water surface
  // would otherwise draw the same box as a mesh, and the one thing a hierarchy
  // row has to say is what the entity is.
  { id: 'water', icon: Waves, order: 6 },
];
