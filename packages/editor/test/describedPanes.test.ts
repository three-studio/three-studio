import { createPrefabInstance, fixedId } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { panesIn } from './panes';
import { builtInRegistries } from './registries';
import { testServices } from './services';

const registries = builtInRegistries();
const services = testServices({ registries });
const { rows } = panesIn(registries, services);

/*
 * The pane of the kernel's own type, derived, row for row what it was when
 * written by hand, and no pane written by hand at all. What a feature's types
 * show is its own tests' to hold.
 */

describe('the prefab instance\'s pane', () => {
  it('is what was written by hand: its prefab, then its seven actions', () => {
    expect(rows(createPrefabInstance(fixedId('asset', 'tree')))).toEqual([
      { params: { view: 'asset', assetKind: 'prefab' }, path: ['assetId'], label: 'Prefab' },
      { kind: 'action', title: 'Open Prefab' },
      { kind: 'action', title: 'Create Variant…' },
      { kind: 'action', title: 'Show in Project' },
      { kind: 'action', title: 'Select All Instances' },
      { kind: 'action', title: 'Apply Overrides' },
      { kind: 'action', title: 'Revert Overrides' },
      { kind: 'action', title: 'Unpack' },
    ]);
  });
});

describe('every pane', () => {
  it('is derived: the registry holds what types add to theirs, never a pane of its own', () => {
    for (const extension of registries.panes.values()) expect(extension).not.toHaveProperty('fields');
  });
});
