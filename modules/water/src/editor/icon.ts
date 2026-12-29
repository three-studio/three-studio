import type { HierarchyIcon } from '@three-studio/editor';
import { Waves } from 'lucide-react';

/**
 * Behind the types that say more of a row, and still ahead of the fall-through:
 * a water surface would otherwise draw the same box as a mesh, and the one thing
 * a hierarchy row has to say is what the entity is.
 */
export const icon: HierarchyIcon = { id: 'water', icon: Waves, order: 6 };
