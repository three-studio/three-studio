import type { HierarchyIcon } from '@three-studio/editor';
import { Volume2 } from 'lucide-react';

/**
 * After a prefab, a light and a camera, and before the fall-through: an entity
 * that is a sound and nothing else is very common — a dropped clip makes one —
 * and a row of identical boxes is a hierarchy nobody can scan.
 */
export const icons: readonly HierarchyIcon[] = [
  { id: 'audioSource', icon: Volume2, order: 4 },
  { id: 'audioListener', icon: Volume2, order: 5 },
];
