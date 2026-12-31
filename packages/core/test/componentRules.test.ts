import { describe, expect, it } from 'vitest';
import type { ComponentDefinition } from '../src/components';
import { createPrefabInstance } from '../src/components/prefabInstance/defaults';
import { fixedId } from '../src/ids';
import { createCoreRegistries, type CoreRegistries } from '../src/registries';
import { componentFits, componentsFollowingDrawing } from '../src/scene/componentRules';
import { createEntity } from '../src/scene/entity';
import { expandPrefabs } from '../src/scene/prefab';
import type { ComponentTypeId } from '../src/scene/schema';
import * as samples from '../../../test/samples/core';
import { adding, nest, prefabWith, sceneWith, typesAdding } from './fixtures';
import { builtInRegistries } from './registries';

/*
 * What each type declares about the others on its entity — what it requires,
 * what it excludes, whether it stacks — read in one place, for the menu that
 * offers a type and for the command that adds it. What a feature's types say of
 * each other is its own tests' to hold.
 */

const registries = builtInRegistries();
samples.activate(registries);

/** Registries holding these definitions alone, for a type declaring what no built-in does. */
function registriesOf(...definitions: readonly ComponentDefinition[]): CoreRegistries {
  const made = createCoreRegistries();
  for (const definition of definitions) made.components.register(definition);
  return made;
}

/** A box that says it shares its entity with no beacon, which says nothing back. */
const loneBox = { ...samples.boxType, excludes: ['sample.beacon'] } satisfies ComponentDefinition;

describe('componentFits', () => {
  const present = (...types: ComponentTypeId[]): ReadonlySet<ComponentTypeId> => new Set(types);

  it('refuses one beside the other of two types, though only one of them says so', () => {
    const using = registriesOf(loneBox, samples.beaconType);

    expect(componentFits(using, 'sample.box', present('sample.beacon'))).toBe(false);
    expect(componentFits(using, 'sample.beacon', present('sample.box'))).toBe(false);
    expect(componentFits(using, 'sample.box', present('sample.relay', 'sample.runner'))).toBe(true);
  });

  it('refuses a second of a type that does not stack, a Beacon', () => {
    expect(componentFits(registries, 'sample.beacon', present('sample.beacon'))).toBe(false);
    expect(componentFits(registries, 'sample.beacon', present('sample.box'))).toBe(true);
  });

  it('lets a second Relay and a second Runner join', () => {
    expect(componentFits(registries, 'sample.relay', present('sample.relay', 'sample.beacon'))).toBe(true);
    expect(componentFits(registries, 'sample.runner', present('sample.runner'))).toBe(true);
  });

  it('refuses a type the registries do not hold: nothing could make one', () => {
    expect(componentFits(registriesOf(samples.boxType), 'sample.eye', present())).toBe(false);
  });
});

describe('the companions a type brings', () => {
  const withBeacon = (name: string) => createEntity(name, [samples.beaconType.create()]);

  it('are what it requires, and none for what its entity holds', () => {
    expect(typesAdding(registries, 'sample.relay', createEntity('Relay'))).toEqual(['sample.relay', 'sample.beacon']);
    expect(typesAdding(registries, 'sample.relay', withBeacon('Tower'))).toEqual(['sample.relay']);
  });

  it('are none where it says another entity has it', () => {
    const lamps = [withBeacon('Lamp'), withBeacon('Lamp')];
    const mast = nest(createEntity('Mast'), ...lamps);

    expect(typesAdding(registries, 'sample.relay', mast, sceneWith([mast, ...lamps]))).toEqual(['sample.relay']);
  });

  it('are asked of the expanded scene, where what a prefab placed under it holds counts', () => {
    const lamp = withBeacon('Lamp');
    const LAMP = fixedId('asset', 'lamp');
    const prefabs = new Map([[LAMP, { ...prefabWith('Lamp', [lamp], lamp.entity.id), id: LAMP }]]);
    const placed = createEntity('Lamp', [createPrefabInstance(LAMP)]);
    const mast = nest(createEntity('Mast'), placed);
    const scene = sceneWith([mast, placed]);

    expect(typesAdding(registries, 'sample.relay', mast, scene)).toEqual(['sample.relay', 'sample.beacon']);
    expect(typesAdding(registries, 'sample.relay', mast, expandPrefabs(registries, scene, prefabs).scene)).toEqual(['sample.relay']);
  });
});

describe('what is refused', () => {
  it('answers `null` for a type that does not fit, and adds nothing', () => {
    expect(adding(registriesOf(loneBox, samples.beaconType), 'sample.box', samples.beaconEntity())).toBeNull();
    expect(adding(registries, 'sample.eye', createEntity('Eye', [samples.eyeType.create()]))).toBeNull();
  });

  it('answers `null` when a companion does not fit, rather than bringing the others', () => {
    const eye = { ...samples.eyeType, requires: [{ type: 'sample.box' }] } satisfies ComponentDefinition;
    const using = registriesOf(loneBox, samples.beaconType, eye);

    expect(adding(using, 'sample.eye', samples.beaconEntity())).toBeNull();
  });

  it('throws on a requirement no activation registered: the type is defined wrong for this build', () => {
    const watcher = { ...samples.eyeType, requires: [{ type: 'sample.beacon' }] } satisfies ComponentDefinition;

    expect(() => adding(registriesOf(watcher), 'sample.eye', createEntity('Eye'))).toThrow('"sample.beacon"');
  });
});

describe('a requirement any type declares', () => {
  it('brings the type it names, through that type\'s own factory', () => {
    const watcher = { ...samples.eyeType, requires: [{ type: 'sample.beacon' }] } satisfies ComponentDefinition;
    const using = registriesOf(watcher, samples.beaconType);

    expect(typesAdding(using, 'sample.eye', createEntity('Eye'))).toEqual(['sample.eye', 'sample.beacon']);
  });

  it('stops where two types require each other: each brings the other once', () => {
    const using = registriesOf(
      { ...samples.beaconType, requires: [{ type: 'sample.eye' }] },
      { ...samples.eyeType, requires: [{ type: 'sample.beacon' }] },
    );

    expect(typesAdding(using, 'sample.eye', createEntity('Lighthouse'))).toEqual(['sample.eye', 'sample.beacon']);
  });
});

describe('what follows the drawing', () => {
  /*
   * What Unpack Model hands from the host to every piece that draws: a relay
   * that reaches as far as its entity draws has nothing to reach once the
   * drawing has passed to the pieces.
   */
  const asDrawn = { ...samples.relayType.create(), reach: samples.reachOf('drawing') };

  it('is what each type declares: a Relay as far as its drawing goes, one of its own reach, a Runner and a Beacon stay', () => {
    const held = [samples.relayType.create(), asDrawn, samples.runnerType.create(), samples.beaconType.create()];

    expect(componentsFollowingDrawing(registries, held)).toEqual([asDrawn]);
  });

  it('leaves a component whose type the registries do not hold where it is: nothing says it moves', () => {
    expect(componentsFollowingDrawing(registriesOf(samples.boxType), [asDrawn])).toEqual([]);
  });

  it('is any type\'s to declare', () => {
    const runner = samples.runnerType.create();
    const using = registriesOf({ ...samples.runnerType, followsDrawing: () => true } satisfies ComponentDefinition);

    expect(componentsFollowingDrawing(using, [runner])).toEqual([runner]);
  });
});
