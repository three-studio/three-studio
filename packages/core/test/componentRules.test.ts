import {
  cameraType,
  componentFits,
  componentsFollowingDrawing,
  createCoreRegistries,
  createEntity,
  createModelEntity,
  createPrefabInstance,
  expandPrefabs,
  fixedId,
  lightType,
  meshType,
  modelType,
  type ComponentDefinition,
  type ComponentTypeId,
  type CoreRegistries,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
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

describe('componentFits', () => {
  const present = (...types: ComponentTypeId[]): ReadonlySet<ComponentTypeId> => new Set(types);

  it('refuses a mesh beside a model, and a model beside a mesh, though only the mesh says so', () => {
    expect(componentFits(registries, 'mesh', present('model'))).toBe(false);
    expect(componentFits(registries, 'model', present('mesh'))).toBe(false);
    expect(componentFits(registries, 'mesh', present('sample.relay', 'sample.runner'))).toBe(true);
  });

  it('refuses a second of a type that does not stack, a Camera', () => {
    expect(componentFits(registries, 'camera', present('camera'))).toBe(false);
    expect(componentFits(registries, 'camera', present('light'))).toBe(true);
  });

  it('lets a second Relay and a second Runner join', () => {
    expect(componentFits(registries, 'sample.relay', present('sample.relay', 'sample.beacon'))).toBe(true);
    expect(componentFits(registries, 'sample.runner', present('sample.runner'))).toBe(true);
  });

  it('refuses a type the registries do not hold: nothing could make one', () => {
    expect(componentFits(registriesOf(meshType), 'camera', present())).toBe(false);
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
    expect(adding(registries, 'mesh', createModelEntity(fixedId('asset', 'chair'), 'Chair'))).toBeNull();
    expect(adding(registries, 'camera', createEntity('Eye', [cameraType.create()]))).toBeNull();
  });

  it('answers `null` when a companion does not fit, rather than bringing the others', () => {
    const lamp = { ...lightType, requires: [{ type: 'mesh' }] } satisfies ComponentDefinition;
    const using = registriesOf(meshType, modelType, lamp);
    const chair = createModelEntity(fixedId('asset', 'chair'), 'Chair');

    expect(adding(using, 'light', chair)).toBeNull();
  });

  it('throws on a requirement no activation registered: the type is defined wrong for this build', () => {
    const watcher = { ...cameraType, requires: [{ type: 'light' }] } satisfies ComponentDefinition;

    expect(() => adding(registriesOf(watcher), 'camera', createEntity('Eye'))).toThrow('"light"');
  });
});

describe('a requirement any type declares', () => {
  it('brings the type it names, through that type\'s own factory', () => {
    const watcher = { ...cameraType, requires: [{ type: 'light' }] } satisfies ComponentDefinition;
    const using = registriesOf(watcher, lightType);

    expect(typesAdding(using, 'camera', createEntity('Eye'))).toEqual(['camera', 'light']);
  });

  it('stops where two types require each other: each brings the other once', () => {
    const using = registriesOf(
      { ...samples.beaconType, requires: [{ type: 'camera' }] },
      { ...cameraType, requires: [{ type: 'sample.beacon' }] },
    );

    expect(typesAdding(using, 'camera', createEntity('Lighthouse'))).toEqual(['camera', 'sample.beacon']);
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
    expect(componentsFollowingDrawing(registriesOf(modelType), [asDrawn])).toEqual([]);
  });

  it('is any type\'s to declare', () => {
    const runner = samples.runnerType.create();
    const using = registriesOf({ ...samples.runnerType, followsDrawing: () => true } satisfies ComponentDefinition);

    expect(componentsFollowingDrawing(using, [runner])).toEqual([runner]);
  });
});
