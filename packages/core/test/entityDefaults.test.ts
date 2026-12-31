import { describe, expect, it } from 'vitest';
import { isPlaceable, type ComponentDefinition } from '../src/components';
import { createCoreRegistries } from '../src/registries';
import { createEntity } from '../src/scene/entity';
import * as samples from '../../../test/samples/core';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
samples.activate(registries);

describe('whose position means something', () => {
  it('places what a type stands somewhere to do, and not what does the same from everywhere', () => {
    const everywhere = createCoreRegistries();
    everywhere.components.register({ ...samples.beaconType, placeable: () => false } satisfies ComponentDefinition);
    everywhere.components.register(samples.boxType);

    expect(isPlaceable(registries, samples.beaconEntity())).toBe(true);
    expect(isPlaceable(everywhere, samples.beaconEntity())).toBe(false);
    // One that stands somewhere beside it, and the entity does.
    expect(isPlaceable(everywhere, createEntity('Lamp', [samples.beaconType.create(), samples.boxType.create()]))).toBe(true);
  });

  it('places an empty, which carries no components at all', () => {
    // `every` over nothing is true, so the obvious spelling of the rule above
    // answers "not placeable" here — and the group would land at the origin
    // while everything the author put in it landed in front of the camera.
    expect(isPlaceable(registries, createEntity('Empty'))).toBe(true);
  });
});
