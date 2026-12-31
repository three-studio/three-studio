import { activateCore, assertDefined } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { activateRuntime, createRuntimeRegistries } from '../src/registries';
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
    const registries = sampledRegistries();
    const box = assertDefined(registries.systems.get('sample.box'), 'the box’s system');

    expect(() => registries.systems.register({ id: 'sample.box', create: box.create })).toThrow(/already registered/);
    expect(registries.systems.get('sample.box')).toBe(box);
  });

  it('leaves both registries empty once the activation is disposed', () => {
    const registries = createRuntimeRegistries();
    activateCore(registries);
    activateRuntime(registries).dispose();

    expect(registries.systems.values()).toEqual([]);
    expect(registries.behaviours.values()).toEqual([]);
  });
});
