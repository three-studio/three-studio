import { skyType } from '@three-studio/environment/core';
import { expect, it } from 'vitest';
import { addMenuGroups } from '../../../packages/editor/src/shell/addMenu';
import { windowRegistries } from './windowRegistries';

const registries = windowRegistries();

/* What the editor shows of what surrounds a scene, but for the panes, which `panes.test.ts` holds. */

it('is offered under one Environment, an entity of its name for each of the three', () => {
  const group = addMenuGroups(registries.addMenu).find(({ label }) => label === 'Environment');
  expect(group?.entries.map((entry) => entry?.label)).toEqual(['Sky', 'Environment Light', 'Fog']);
  const made = group?.entries.map((entry) => entry?.create());
  expect(made?.map((template) => [template?.entity.name, template?.components.map(({ type }) => type)])).toEqual([
    ['Sky', ['sky']],
    ['Environment Light', ['environmentLight']],
    ['Fog', ['fog']],
  ]);
});

it('has an icon each, the sky’s for an entity that holds all three', () => {
  const orders = (['sky', 'environmentLight', 'fog'] as const).map((id) => registries.icons.get(id)?.order ?? Number.NaN);
  expect(orders).toEqual([...orders].sort((one, other) => one - other));
  expect(orders.every(Number.isFinite)).toBe(true);
});

it('has nothing over the view: none of the three is anywhere to be picked', () => {
  expect(registries.overlays.get(skyType.id)).toBeUndefined();
});
