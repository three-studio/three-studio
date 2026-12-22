import { activateCore } from '@three-studio/core';
import { SCRIPT_CHANNELS } from '@three-studio/host-api';
import { describe, expect, it } from 'vitest';
import { activateBackend, createBackendRegistries, serveChannel, type BackendRegistries } from '../src/index';

/*
 * The backend's registries, as the main's root makes and fills them: the
 * core's, and the channels the kernel serves by contribution.
 */

function filled(): BackendRegistries {
  const registries = createBackendRegistries();
  activateCore(registries);
  activateBackend(registries);
  return registries;
}

describe('the backend registries', () => {
  it("hold the scripts' channels once the backend is activated", () => {
    expect(filled().channels.values().map(({ id }) => id).sort()).toEqual(
      Object.values(SCRIPT_CHANNELS).map(({ name }) => name).sort(),
    );
  });

  it('refuse a channel whose id is taken, by name', () => {
    const again = serveChannel(SCRIPT_CHANNELS.build, () => ({ code: '', errors: [], warnings: [], scriptCount: 0 }));
    expect(() => filled().channels.register(again)).toThrow('The channel "scripts.build" is already registered.');
  });

  it('let go of what an activation registered when it is disposed', () => {
    const registries = createBackendRegistries();
    activateCore(registries);
    activateBackend(registries).dispose();
    expect(registries.channels.values()).toEqual([]);
  });
});
