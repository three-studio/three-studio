import { checked, checks, fixedId } from '@three-studio/core';
import { describe, expect, it, vi } from 'vitest';
import {
  CHANNELS,
  EVENTS,
  SCRIPT_CHANNELS,
  callHost,
  contributedName,
  createStudioBridge,
  handleOf,
  listenHost,
  oneArgument,
  type ContributedChannel,
  type ContributedEvent,
  type HostHandle,
  type HostTransport,
  type WindowIdentity,
} from '../src/index';

/*
 * A contributed channel end to end, over the real client and a map of handlers
 * standing in for Electron: passed through by the preload, its arguments
 * decoded by the host, its reply by the window.
 */

const identity: WindowIdentity = {
  platform: 'darwin',
  windowRole: 'editor',
  projectPath: '/projects/Samples',
  sceneId: fixedId('scene', 'main'),
  versions: { electron: '1', chrome: '2', node: '3' },
  smoke: false,
};

const shout: ContributedChannel<[string], string> = {
  name: fixedId('channel', 'probe.shout'),
  args: oneArgument(checked(checks.string)),
  reply: checked(checks.string),
};
const shouted: ContributedEvent<string> = { name: fixedId('channel', 'probe.shouted'), decode: checked(checks.string) };

/** A window over the handlers a host registered, refusing any other name as Electron does. */
function windowOver(handlers: ReadonlyMap<string, HostHandle<string>>) {
  const listeners = new Map<string, (value: unknown) => void>();
  const transport: HostTransport = {
    invoke: async (name, args) => {
      const handle = handlers.get(name);
      if (handle === undefined) throw new Error(`No handler registered for '${name}'`);
      return handle('window', args);
    },
    send: () => undefined,
    on: (name, listener) => {
      listeners.set(name, listener);
      return () => listeners.delete(name);
    },
    pathForFile: () => '',
  };
  return { bridge: createStudioBridge(transport, identity), listeners };
}

describe('a contributed channel', () => {
  it('carries a call to its handler and its reply back', async () => {
    const handler = vi.fn((_window: string, said: string) => said.toUpperCase());
    const { bridge } = windowOver(new Map([[contributedName(shout.name), handleOf(shout, handler)]]));

    expect(await callHost(bridge, shout, 'hey')).toBe('HEY');
    expect(handler.mock.calls).toEqual([['window', 'hey']]);
  });

  it('refuses an argument before its handler, naming the channel and the place', async () => {
    const handler = vi.fn((_window: string, said: string) => said);
    const { bridge } = windowOver(new Map([[contributedName(shout.name), handleOf(shout, handler)]]));

    await expect(bridge.contributed.invoke(shout.name, [42])).rejects.toThrow(
      'probe.shout: arguments refused\n[0]: expected a string, found 42',
    );
    expect(handler).not.toHaveBeenCalled();
  });

  it('refuses in the window a reply its decoder does not read', async () => {
    const { bridge } = windowOver(new Map([[contributedName(shout.name), () => Promise.resolve(42)]]));

    await expect(callHost(bridge, shout, 'hey')).rejects.toThrow('probe.shout: reply refused');
  });

  it('reaches what is registered under the prefix alone: an id nobody serves, and a kernel channel, are refused', async () => {
    const open = vi.fn(() => Promise.resolve(null));
    const { bridge } = windowOver(new Map([[CHANNELS.project.open.name, open]]));

    await expect(callHost(bridge, shout, 'hey')).rejects.toThrow("No handler registered for 'contributed:probe.shout'");
    await expect(bridge.contributed.invoke(CHANNELS.project.open.name, [null])).rejects.toThrow(
      "No handler registered for 'contributed:project:open'",
    );
    expect(open).not.toHaveBeenCalled();
  });

  it('shares no name with the kernel: none of its channels or events starts with the prefix', () => {
    const names = [
      ...Object.values(CHANNELS).flatMap((group) => Object.values(group).map((channel) => channel.name)),
      ...Object.values(EVENTS).map((event) => event.name),
    ];
    expect(names.filter((name) => name.startsWith(contributedName('')))).toEqual([]);
  });
});

describe('a contributed event', () => {
  it('reaches its listener decoded, and never when its decoder refuses it', () => {
    const { bridge, listeners } = windowOver(new Map());
    const heard = vi.fn();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const stop = listenHost(bridge, shouted, heard);
    const deliver = listeners.get(contributedName(shouted.name));
    deliver?.('hey');
    deliver?.(42);

    expect(heard.mock.calls).toEqual([['hey']]);
    expect(String(error.mock.calls[0]?.[0])).toMatch(/^probe\.shouted: event refused/);
    stop();
    expect(listeners.size).toBe(0);
    error.mockRestore();
  });
});

describe("the scripts' channels", () => {
  it('read what crosses on each, and refuse what does not belong there', () => {
    const built = { code: 'export {};', errors: [], warnings: ['w'], scriptCount: 1 };
    expect(SCRIPT_CHANNELS.build.args([])).toEqual({ ok: true, value: [] });
    expect(SCRIPT_CHANNELS.build.reply(structuredClone(built), [])).toEqual({ ok: true, value: built });
    expect(SCRIPT_CHANNELS.build.reply({ ...built, code: 1 }, []).ok).toBe(false);

    expect(SCRIPT_CHANNELS.create.args(['Player'])).toEqual({ ok: true, value: ['Player'] });
    expect(SCRIPT_CHANNELS.create.args([]).ok).toBe(false);
    expect(SCRIPT_CHANNELS.create.reply('assets/scripts/Player.ts', []).ok).toBe(true);

    expect(SCRIPT_CHANNELS.writeTypings.args([{ text: 'declare const x: 1;' }]).ok).toBe(false);
    expect(SCRIPT_CHANNELS.writeTypings.reply(undefined, []).ok).toBe(true);
  });
});
