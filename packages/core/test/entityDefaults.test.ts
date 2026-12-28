import { createEntity, isPlaceable } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();

describe('whose position means something', () => {
  it('places an empty, which carries no components at all', () => {
    // `every` over nothing is true, so the obvious spelling of the rule above
    // answers "not placeable" here — and the group would land at the origin
    // while everything the author put in it landed in front of the camera.
    expect(isPlaceable(registries, createEntity('Empty'))).toBe(true);
  });
});
