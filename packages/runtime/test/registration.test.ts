import { activateCore, assertDefined } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { MeshSystem } from '../src/components/mesh/MeshSystem';
import { activateRuntime, createRuntimeRegistries } from '../src/registries';
import { defineSystem } from '../src/systems/ComponentSystem';
import { sampledRegistries } from './registries';

/*
 * Two definitions under one id used to be a silent replacement: the second
 * import to run won, and which one that was depended on the order a bundler
 * evaluated modules in. A registry refuses the second, so two modules claiming
 * one type fail at start-up, by name.
 */
describe('built-in registrations', () => {
  it('refuses to replace a registered behaviour', () => {
    const registries = sampledRegistries();
    const beacon = assertDefined(registries.behaviours.get('sample.beacon'), 'the beacon’s behaviour');

    expect(() => registries.behaviours.register({ id: 'sample.beacon', order: 40, create: () => null })).toThrow(
      /already registered/,
    );
    expect(registries.behaviours.get('sample.beacon')).toBe(beacon);
  });

  it('refuses to replace a registered component system', () => {
    const registries = createRuntimeRegistries();
    activateCore(registries);
    activateRuntime(registries);
    const mesh = registries.systems.get('mesh');
    expect(mesh?.create()).toBeInstanceOf(MeshSystem);

    expect(() => registries.systems.register(defineSystem('mesh', () => new MeshSystem()))).toThrow(
      /already registered/,
    );
    expect(registries.systems.get('mesh')).toBe(mesh);
  });

  it('leaves both registries empty once the activation is disposed', () => {
    const registries = createRuntimeRegistries();
    activateCore(registries);
    activateRuntime(registries).dispose();

    expect(registries.systems.values()).toEqual([]);
    expect(registries.behaviours.values()).toEqual([]);
  });
});
