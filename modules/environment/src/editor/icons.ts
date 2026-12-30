import type { HierarchyIcon } from '@three-studio/editor';
import { CloudFog, CloudSun, Rainbow } from 'lucide-react';

/** The sky's first, on an entity that holds the three. */
export const icons: readonly HierarchyIcon[] = [
  { id: 'sky', icon: CloudSun, order: 8 },
  { id: 'environmentLight', icon: Rainbow, order: 9 },
  { id: 'fog', icon: CloudFog, order: 10 },
];
