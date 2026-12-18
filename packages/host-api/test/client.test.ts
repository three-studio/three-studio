import { fixedId } from '@three-studio/core';
import { describe, expect, it, vi } from 'vitest';
import { CHANNELS, EVENTS, createStudioBridge, type HostTransport, type WindowIdentity } from '../src/index';
import { samples } from './samples';

/*
 * The client a window holds, over a fake transport: a reply is decoded before
 * its caller hears it, an event before its listener does, and the window's one
 * message is sent as it is.
 */

const identity: WindowIdentity = {
  platform: 'darwin',
  windowRole: 'editor',
  projectPath: '/projects/Samples',
  sceneId: fixedId('scene', 'main'),
  versions: { electron: '1', chrome: '2', node: '3' },
  smoke: false,
};

/** A transport answering each call with `reply`, and recording what was sent and who listens. */
function transport(reply: unknown) {
  const listeners = new Map<string, (value: unknown) => void>();
  const sent: [string, unknown][] = [];
  const invoked: [string, readonly unknown[]][] = [];
  const fake: HostTransport = {
    invoke: (name, args) => {
      invoked.push([name, args]);
      return Promise.resolve(reply);
    },
    send: (name, value) => void sent.push([name, value]),
    on: (name, listener) => {
      listeners.set(name, listener);
      return () => listeners.delete(name);
    },
    pathForFile: () => '/dropped/file.png',
  };
  return { fake, listeners, sent, invoked };
}

describe('the client', () => {
  it('carries the window\'s identity, and sends a call\'s arguments on its channel', async () => {
    const { fake, invoked } = transport(samples.project.open.reply);
    const bridge = createStudioBridge(fake, identity);

    expect(bridge.windowRole).toBe('editor');
    expect(bridge.platform).toBe('darwin');
    expect(await bridge.project.open('/projects/Samples', null)).toEqual(samples.project.open.reply);
    expect(invoked).toEqual([[CHANNELS.project.open.name, ['/projects/Samples', null]]]);
    expect(bridge.assets.pathForFile(new File([], 'file.png'))).toBe('/dropped/file.png');
  });

  it('rejects a call whose reply its decoder refuses, naming the channel and the fault', async () => {
    const { sceneJson: _gone, ...opened } = samples.project.open.reply;
    const bridge = createStudioBridge(transport(opened).fake, identity);

    await expect(bridge.project.open('/projects/Samples', null)).rejects.toThrow(
      'project:open: reply refused\nsceneJson: is missing',
    );
  });

  it('passes a host\'s refusal on as it came', async () => {
    const fake: HostTransport = { ...transport(null).fake, invoke: () => Promise.reject(new Error('project:readScene: arguments refused')) };
    await expect(createStudioBridge(fake, identity).project.readScene('x')).rejects.toThrow('project:readScene: arguments refused');
  });

  it('hands a listener an event its decoder reads, and never one it refuses', () => {
    const { fake, listeners } = transport(null);
    const bridge = createStudioBridge(fake, identity);
    const heard = vi.fn();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const stop = bridge.devices.onChanged(heard);
    const deliver = listeners.get(EVENTS.devicesChanged.name);
    deliver?.(samples.devices.status.reply);
    deliver?.({ state: 'paused' });

    expect(heard.mock.calls).toEqual([[samples.devices.status.reply]]);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]?.[0])).toMatch(/^devices:changed: event refused/);
    stop();
    expect(listeners.has(EVENTS.devicesChanged.name)).toBe(false);
    error.mockRestore();
  });

  it('sends setDirty as the window\'s one message', () => {
    const { fake, sent } = transport(null);
    createStudioBridge(fake, identity).project.setDirty(true);
    expect(sent).toEqual([[EVENTS.setDirty.name, true]]);
  });
});
