import { activateCore, checks, checked, fixedId } from '@three-studio/core';
import { noArguments } from '@three-studio/host-api';
import { describe, expect, it } from 'vitest';
import { activateBackend, createBackendRegistries, serveChannel } from '../src/index';
import { builtInRegistries } from './registries';

/*
 * The backend's registries, as the main's root makes and fills them: the
 * core's, the asset kinds' parts, and the channels features serve by
 * contribution.
 */

describe('the backend registries', () => {
  it('refuse a channel whose id is taken, by name', () => {
    const { channels } = builtInRegistries();
    const greet = { name: fixedId('channel', 'sample.greet'), args: noArguments(), reply: checked(checks.string) };
    channels.register(serveChannel(greet, () => 'hello'));
    expect(() => channels.register(serveChannel(greet, () => 'again'))).toThrow('The channel "sample.greet" is already registered.');
  });

  it('let go of what an activation registered when it is disposed', () => {
    const registries = createBackendRegistries();
    activateCore(registries);
    activateBackend(registries).dispose();
    expect(registries.channels.values()).toEqual([]);
    expect(registries.assetKindBackends.values()).toEqual([]);
  });
});
