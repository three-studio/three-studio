import { describe, expect, it } from 'vitest';
import { contextFor, contextForAsset, currentContext } from '../src/commands/registry';
import { builtInRegistries } from './registries';
import { testHost, testServices } from './services';
import { fixedId } from '@three-studio/core';

/*
 * A window's services, as a test makes them: one object per window, nothing
 * shared with another, the viewport made only when asked.
 */

const registries = builtInRegistries();

describe("a window's services", () => {
  it('share nothing with another window\'s: no viewport before one is asked for, a stack each', () => {
    const one = testServices({ registries });
    const two = testServices({ registries });

    expect(one.viewport.current()).toBeNull();
    expect(two.viewport.current()).toBeNull();
    expect(one.viewport).not.toBe(two.viewport);

    one.overlays.open({ id: 'dialog', kind: 'modal', close: () => {} });
    expect(one.overlays.covers('modal')).toBe(true);
    expect(two.overlays.covers('modal')).toBe(false);
  });

  it("hand a command's context the services its caller holds", () => {
    const services = testServices({ registries });

    expect(currentContext(registries, services).services).toBe(services);
    expect(contextFor(registries, services, []).services).toBe(services);
    expect(contextForAsset(registries, services, fixedId('asset', 'brick')).services).toBe(services);
  });
});

describe('the test host', () => {
  it('rejects a call it has no answer for, naming its channel', async () => {
    await expect(testHost().bridge.project.listRecent()).rejects.toThrow('project:listRecent: no answer in this test');
  });

  it('refuses an answer of the wrong shape, as the window refuses a reply', async () => {
    const { bridge } = testHost({ 'project:listRecent': 42 });
    await expect(bridge.project.listRecent()).rejects.toThrow('project:listRecent: reply refused');
  });

  it('answers a call by its wire name, and records what the window sent', async () => {
    const host = testHost({ 'project:listRecent': [] });
    await expect(host.bridge.project.listRecent()).resolves.toEqual([]);

    host.bridge.project.setDirty(true);
    expect(host.sent).toEqual([['project:setDirty', true]]);
  });
});
