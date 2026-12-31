import { skyType } from '@three-studio/environment/core';
import { expect, it } from 'vitest';
import { sceneRows } from '../../../packages/editor/src/inspector/scenePane';
import { addMenuGroups } from '../../../packages/editor/src/shell/addMenu';
import { sceneWith } from '../../../packages/core/test/fixtures';
import { testServices } from '../../../packages/editor/test/services';
import { surrounding } from './scenes';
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

it('is what the Inspector shows of a scene, one of each, and nothing else', () => {
  const { documents } = testServices({ registries });
  documents.load(sceneWith([surrounding('Outside', { sky: skyType.create().source })]));
  const shown = () => sceneRows(registries, documents).map(({ label, title }) => [label, title]);
  expect(shown()).toEqual([
    ['Sky', 'Outside'],
    ['Environment Light', 'Add'],
    ['Fog', 'Add'],
  ]);

  sceneRows(registries, documents).at(-1)?.run();
  expect(shown()).toEqual([
    ['Sky', 'Outside'],
    ['Environment Light', 'Add'],
    ['Fog', 'Outside'],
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
