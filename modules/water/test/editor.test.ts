import { Waves } from 'lucide-react';
import { expect, it } from 'vitest';
import { addMenuGroups } from '../../../packages/editor/src/shell/addMenu';
import { windowRegistries } from './windowRegistries';

const registries = windowRegistries();

/* What a water surface shows in the editor, but for its pane, which `pane.test.ts` holds. */

it('is offered under Environment, headed Water, with its icon and no marker: it draws geometry of its own', () => {
  const group = addMenuGroups(registries.addMenu).find(({ label }) => label === 'Environment');
  expect(group?.entries.map((entry) => entry?.label)).toEqual(['Water']);
  expect(registries.components.get('water')?.label).toBe('Water');
  expect(registries.icons.get('water')?.icon).toBe(Waves);
  expect(registries.overlays.get('water')).toMatchObject({ drawsGeometry: true, marker: null, helper: null });
});
