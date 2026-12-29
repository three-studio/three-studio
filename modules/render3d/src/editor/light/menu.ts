import type { AddMenuGroup } from '@three-studio/editor';
import { createLightEntity, type LightKind } from '@three-studio/render3d/core';

/**
 * Shorter than the entity names: the submenu title already says "Light".
 *
 * Ordered by how often one is reached for, not alphabetically — and the two
 * scene-wide kinds sit last because they are the ones that ignore where they
 * are put.
 */
const KINDS: readonly { readonly kind: LightKind; readonly label: string }[] = [
  { kind: 'directional', label: 'Directional' },
  { kind: 'point', label: 'Point' },
  { kind: 'spot', label: 'Spot' },
  { kind: 'rectArea', label: 'Area' },
  { kind: 'projector', label: 'Projector' },
  { kind: 'ambient', label: 'Ambient' },
  { kind: 'hemisphere', label: 'Hemisphere' },
];

export const menu: AddMenuGroup = {
  id: 'light',
  label: 'Light',
  order: 2,
  entries: KINDS.map(({ kind, label }) => ({ label, create: () => createLightEntity(kind) })),
};
