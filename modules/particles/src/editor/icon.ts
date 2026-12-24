import type { HierarchyIcon } from '@three-studio/editor';
import { Sparkles } from 'lucide-react';

/**
 * After the kernel's, beside water and for the same reason: an emitter draws
 * nothing an author can click, so the row is the only place the tree can say
 * what it is.
 */
export const icon: HierarchyIcon = { id: 'particleEmitter', icon: Sparkles, order: 7 };
