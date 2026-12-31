import { isRecord } from '@three-studio/core';
import type { DeviceLogs } from '@three-studio/devices/host-api';
import { describe, expect, it as base, vi } from 'vitest';
import { pngOf } from '../../../apps/desktop/test/png';
import { DeviceLink, type DeviceFrame, type DeviceStream } from '../src/backend/deviceLink';

/*
 * The server's side of the link with each device, without HTTP: a stream is
 * anything that can be written to and ended, and a message is the body a
 * device posted. Every device here is a phone that will never be picked up.
 */

const L1 = 'L1aunch0000a';
const L2 = 'L2aunch0000b';
const TOKEN = 'tokentokentokentokento';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

interface RecordedStream extends DeviceStream {
  written: string[];
  ended: boolean;
}

function recorded(): RecordedStream {
  const stream: RecordedStream = {
    written: [],
    ended: false,
    write: (text) => {
      stream.written.push(text);
    },
    end: () => {
      stream.ended = true;
    },
  };
  return stream;
}

/**
 * What a stream was sent once open, as messages: the `data:` lines, parsed,
 * after the two every stream starts with — `retry`, then the options its page
 * draws by.
 */
function messages(stream: RecordedStream): Record<string, unknown>[] {
  return stream.written
    .slice(2)
    .filter((text) => text.startsWith('data: '))
    .map((text) => {
      const message: unknown = JSON.parse(text.slice('data: '.length));
      if (!isRecord(message)) throw new Error(`not a message: ${text}`);
      return message;
    });
}

function types(stream: RecordedStream): unknown[] {
  return messages(stream).map((message) => message['type']);
}

function hello(device: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: 1,
    device,
    launch: L1,
    userAgent: IPHONE,
    screen: { width: 393, height: 852, dpr: 3 },
    secureContext: false,
    state: 'running',
    backend: 'webgl',
    error: null,
    ...overrides,
  };
}

function status(device: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { v: 1, device, state: 'running', backend: 'webgl', error: null, ...overrides };
}

/** A device id, distinct for each number. */
const id = (n: number): string => `device${String(n).padStart(4, '0')}`;

/** The link, on a clock the test turns, and what the server around it says and hears. */
const it = base.extend('rig', ({}, { onCleanup }) => {
  vi.useFakeTimers();
  const now: {
    current: string | null;
    /** What a page draws for itself, as the launch options say. */
    clientOptions: { stats: boolean };
    changes: number;
  } = { current: L1, clientOptions: { stats: false }, changes: 0 };
  /** What the link handed on of the devices' lines. */
  const handed: DeviceLogs[] = [];
  const traced: string[] = [];
  const link = new DeviceLink({
    currentLaunch: () => now.current,
    clientOptions: () => now.clientOptions,
    onChange: () => {
      now.changes += 1;
    },
    onLog: (logs) => {
      handed.push(logs);
    },
    trace: (line) => {
      traced.push(line);
    },
  });
  onCleanup(() => {
    link.stop();
    vi.useRealTimers();
  });

  /** A device with a stream open, which said hello. */
  const connect = (device: string, overrides: Record<string, unknown> = {}): RecordedStream => {
    const stream = recorded();
    link.open({ device, token: TOKEN, address: '192.168.1.20', stream });
    link.receive('hello', hello(device, overrides));
    return stream;
  };

  /**
   * Asks a device for its frame, the answer marked as handled: a test that
   * leaves it pending has it rejected by the link's stop, after the test.
   */
  const ask = (device: string): Promise<DeviceFrame> => {
    const asked = link.requestScreenshot(device);
    asked.catch(() => {});
    return asked;
  };

  return { link, now, handed, traced, connect, ask };
});

describe('a stream', () => {
  it('starts by telling the browser how soon to reconnect, then the page what to draw', ({ rig: { link } }) => {
    const stream = recorded();
    link.open({ device: id(1), token: TOKEN, address: '192.168.1.20', stream });

    expect(stream.written).toEqual([
      'retry: 2000\n\n',
      'data: {"v":1,"type":"options","stats":false}\n\n',
    ]);
  });

  it('starts with stats on screen when the launch options draw them', ({ rig: { link, now } }) => {
    now.clientOptions = { stats: true };
    const stream = recorded();
    link.open({ device: id(1), token: TOKEN, address: '192.168.1.20', stream });

    expect(stream.written[1]).toBe('data: {"v":1,"type":"options","stats":true}\n\n');
  });
});

describe('the options a page draws by', () => {
  it('reach every stream of every device when they change, and say how many devices', ({ rig: { link, now, connect } }) => {
    const phone = connect(id(1));
    const secondTab = recorded();
    link.open({ device: id(1), token: TOKEN, address: '192.168.1.20', stream: secondTab });
    const tablet = connect(id(2));
    now.changes = 0;

    now.clientOptions = { stats: true };
    expect(link.sendOptions()).toBe(2);

    for (const stream of [phone, secondTab, tablet]) {
      expect(messages(stream)).toEqual([{ v: 1, type: 'options', stats: true }]);
    }
    // No row reads differently: what a page draws for itself is not shown in one.
    expect(now.changes).toBe(0);
  });
});

describe('a launch', () => {
  it('reaches every device, which starts booting', ({ rig: { link, now, connect } }) => {
    const first = connect(id(1));
    const second = connect(id(2));

    now.current = L2;
    const told = link.launch(L2);

    expect(told).toBe(2);
    expect(messages(first)).toEqual([{ v: 1, type: 'launch', launch: L2 }]);
    expect(messages(second)).toEqual([{ v: 1, type: 'launch', launch: L2 }]);
    expect(link.list().map((device) => device.state)).toEqual(['booting', 'booting']);
  });

  it('reaches every stream of a device', ({ rig: { link, connect } }) => {
    const first = connect(id(1));
    const second = recorded();
    link.open({ device: id(1), token: TOKEN, address: '192.168.1.20', stream: second });

    link.launch(L2);

    expect(types(first)).toEqual(['launch']);
    expect(types(second)).toEqual(['launch']);
  });
});

describe('a hello', () => {
  it('restarts a page on another launch, and that device alone', ({ rig: { link, now, connect } }) => {
    now.current = L2;
    const behind = connect(id(1), { launch: L1 });
    const upToDate = connect(id(2), { launch: L2 });

    expect(messages(behind)).toEqual([{ v: 1, type: 'launch', launch: L2 }]);
    expect(messages(upToDate)).toEqual([]);
    expect(link.list().map((device) => device.state)).toEqual(['booting', 'running']);
  });

  it('starts the game on the waiting page', ({ rig: { connect } }) => {
    const waiting = connect(id(1), { launch: null, state: 'waiting', backend: null });

    expect(messages(waiting)).toEqual([{ v: 1, type: 'launch', launch: L1 }]);
  });

  it('restarts nothing while nothing is launched', ({ rig: { now, connect } }) => {
    now.current = null;
    const waiting = connect(id(1), { launch: null, state: 'waiting', backend: null });

    expect(messages(waiting)).toEqual([]);
  });

  it('names the device from its user agent', ({ rig: { link, connect } }) => {
    connect(id(1));

    expect(link.list()).toEqual([
      {
        id: id(1),
        name: 'iPhone',
        browser: 'Safari',
        userAgent: IPHONE,
        address: '192.168.1.20',
        screen: { width: 393, height: 852, dpr: 3 },
        secureContext: false,
        launch: L1,
        state: 'running',
        backend: 'webgl',
        error: null,
        stats: null,
        reloads: 0,
        connected: true,
      },
    ]);
  });

  it('lists devices in the order they said hello', ({ rig: { link, connect } }) => {
    const late = recorded();
    link.open({ device: id(1), token: TOKEN, address: '192.168.1.20', stream: late });
    connect(id(2));
    link.receive('hello', hello(id(1)));

    expect(link.list().map((device) => device.id)).toEqual([id(2), id(1)]);
  });
});

describe('a status', () => {
  it('is applied, and a heartbeat that changes nothing says nothing', ({ rig: { link, now, connect } }) => {
    connect(id(1), { state: 'booting', backend: null });
    now.changes = 0;

    expect(link.receive('status', status(id(1)))).toBe('applied');
    expect(link.list()[0]).toMatchObject({ state: 'running', backend: 'webgl' });
    expect(now.changes).toBe(1);

    link.receive('status', status(id(1)));
    expect(now.changes).toBe(1);
  });

  it('is ignored from a device that never said hello', ({ rig: { link } }) => {
    link.open({ device: id(1), token: TOKEN, address: '192.168.1.20', stream: recorded() });

    expect(link.receive('status', status(id(1)))).toBe('ignored');
    expect(link.list()).toEqual([]);
  });

  it('is ignored from a device with no stream, malformed, or of a type it does not know', ({ rig: { link, connect } }) => {
    expect(link.receive('hello', hello(id(1)))).toBe('ignored');
    connect(id(2));
    expect(link.receive('status', { v: 2, device: id(2), state: 'running' })).toBe('ignored');
    expect(link.receive('dance', status(id(2)))).toBe('ignored');
  });
});

describe('a batch of lines', () => {
  const lines = [
    { level: 'log', text: 'Shout loaded', count: 1 },
    { level: 'error', text: 'Uncaught Error: late boom (scripts.js:57:13)', count: 2 },
  ];

  function log(device: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return { v: 1, device, launch: L1, lines, dropped: 0, ...overrides };
  }

  it('is handed on with the device’s name and browser, and changes no row', ({ rig: { link, now, handed, connect } }) => {
    connect(id(1));
    now.changes = 0;

    expect(link.receive('log', log(id(1), { dropped: 3 }))).toBe('applied');

    expect(handed).toEqual([
      { device: id(1), name: 'iPhone', browser: 'Safari', lines, dropped: 3 },
    ]);
    expect(now.changes).toBe(0);
  });

  it('says in the trace that lines were lost, and never what they said', ({ rig: { link, traced, connect } }) => {
    connect(id(1));

    link.receive('log', log(id(1), { dropped: 3 }));

    expect(traced.filter((line) => line.includes('lost'))).toEqual([
      `${id(1)} lost 3 lines on the way`,
    ]);
    expect(traced.join('\n')).not.toContain('Shout loaded');
  });

  it('is ignored from a device that never said hello', ({ rig: { link, handed } }) => {
    link.open({ device: id(1), token: TOKEN, address: '192.168.1.20', stream: recorded() });

    expect(link.receive('log', log(id(1)))).toBe('ignored');
    expect(handed).toEqual([]);
  });

  it('is ignored when it is no batch', ({ rig: { link, handed, connect } }) => {
    connect(id(1));

    expect(link.receive('log', log(id(1), { lines: 'x' }))).toBe('ignored');
    expect(link.receive('log', log(id(1), { v: 2 }))).toBe('ignored');
    expect(handed).toEqual([]);
  });

  it('is ignored when its page ran a launch that is no longer current, and spends no rate', ({ rig: { link, now, handed, connect } }) => {
    // The last batch a page sends as it goes arrives once the next launch is
    // current: that run's lines have left every Console.
    now.current = L2;
    connect(id(1), { launch: L2 });

    for (let n = 0; n < 60; n += 1) expect(link.receive('log', log(id(1), { launch: L1 }))).toBe('ignored');
    expect(handed).toEqual([]);

    expect(link.receive('log', log(id(1), { launch: L2 }))).toBe('applied');
    expect(handed).toHaveLength(1);
  });

  it('is handed on from the waiting page while nothing is launched, and from no other launch', ({ rig: { link, now, handed, connect } }) => {
    now.current = null;
    connect(id(1), { launch: null, state: 'waiting', backend: null });

    expect(link.receive('log', log(id(1), { launch: null }))).toBe('applied');
    expect(link.receive('log', log(id(1), { launch: L1 }))).toBe('ignored');
    expect(handed).toHaveLength(1);
  });

  it('hands nothing on when it holds no line and lost none', ({ rig: { link, handed, connect } }) => {
    connect(id(1));

    expect(link.receive('log', log(id(1), { lines: [] }))).toBe('applied');
    expect(handed).toEqual([]);
  });

  it('is limited to 50 in 10 s, which the link’s own messages never spend', ({ rig: { link, handed, traced, connect } }) => {
    connect(id(1));

    for (let n = 0; n < 50; n += 1) expect(link.receive('log', log(id(1)))).toBe('applied');
    expect(link.receive('log', log(id(1)))).toBe('limited');
    expect(link.receive('status', status(id(1)))).toBe('applied');

    expect(handed).toHaveLength(50);
    expect(traced.filter((line) => line.includes('refused'))).toEqual([
      `${id(1)} sent lines too fast: a batch was refused`,
    ]);
    vi.advanceTimersByTime(10_000);
    expect(link.receive('log', log(id(1)))).toBe('applied');
  });

  it('spends nothing of the link’s rate, nor the link of its', ({ rig: { link, connect } }) => {
    // A hello and nineteen statuses: the link's twenty.
    connect(id(1));
    for (let n = 0; n < 19; n += 1) expect(link.receive('status', status(id(1)))).toBe('applied');

    for (let n = 0; n < 50; n += 1) expect(link.receive('log', log(id(1)))).toBe('applied');
    expect(link.receive('status', status(id(1)))).toBe('limited');
  });
});

describe('a page’s stats', () => {
  function report(device: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      v: 1,
      device,
      launch: L1,
      fps: 58,
      p95: 21.4,
      frames: 116,
      drawCalls: 142,
      triangles: 85_210,
      textures: 31,
      gpuMemory: 188_743_680,
      pixelRatio: 3,
      width: 1179,
      height: 2556,
      pinned30: false,
      ...overrides,
    };
  }

  const kept = {
    fps: 58,
    p95: 21.4,
    frames: 116,
    drawCalls: 142,
    triangles: 85_210,
    textures: 31,
    gpuMemory: 188_743_680,
    pixelRatio: 3,
    width: 1179,
    height: 2556,
    pinned30: false,
  };

  it('are kept on the device’s row, from a page on the current launch', ({ rig: { link, now, connect } }) => {
    connect(id(1));
    now.changes = 0;

    expect(link.receive('stats', report(id(1)))).toBe('applied');

    expect(link.list()[0]?.stats).toEqual(kept);
    expect(now.changes).toBe(1);
  });

  it('are ignored from a page on another launch, from a device that never said hello, or malformed', ({ rig: { link, now, connect } }) => {
    now.current = L2;
    connect(id(1), { launch: L2 });
    link.open({ device: id(2), token: TOKEN, address: '192.168.1.21', stream: recorded() });

    expect(link.receive('stats', report(id(1), { launch: L1 }))).toBe('ignored');
    expect(link.receive('stats', report(id(2), { launch: L2 }))).toBe('ignored');
    expect(link.receive('stats', report(id(1), { v: 2, launch: L2 }))).toBe('ignored');
    expect(link.list()[0]?.stats).toBeNull();
  });

  it('are limited to 10 in 10 s, which spend nothing the link and the lines need', ({ rig: { link, connect } }) => {
    connect(id(1));

    for (let n = 0; n < 10; n += 1) expect(link.receive('stats', report(id(1)))).toBe('applied');
    expect(link.receive('stats', report(id(1)))).toBe('limited');

    expect(link.receive('status', status(id(1)))).toBe('applied');
    expect(
      link.receive('log', { v: 1, device: id(1), launch: L1, lines: [], dropped: 0 }),
    ).toBe('applied');
    vi.advanceTimersByTime(10_000);
    expect(link.receive('stats', report(id(1)))).toBe('applied');
  });

  it('are emptied when the device is told to restart: every page is measured on its own', ({ rig: { link, now, connect } }) => {
    connect(id(1));
    connect(id(2));
    link.receive('stats', report(id(1)));
    link.receive('stats', report(id(2)));

    now.current = L2;
    link.launch(L2);
    expect(link.list().map((device) => device.stats)).toEqual([null, null]);

    link.receive('stats', report(id(1), { launch: L2 }));
    link.restart(id(1), L2);
    expect(link.list()[0]?.stats).toBeNull();
  });

  it('are emptied by a hello, which is a new page or a new stream', ({ rig: { link, connect } }) => {
    connect(id(1));
    link.receive('stats', report(id(1)));

    link.receive('hello', hello(id(1)));

    expect(link.list()[0]?.stats).toBeNull();
  });

  it('are emptied when the device’s last stream ends', ({ rig: { link } }) => {
    const stream = recorded();
    const close = link.open({ device: id(1), token: TOKEN, address: '192.168.1.20', stream });
    link.receive('hello', hello(id(1), { reloaded: true }));
    link.receive('stats', report(id(1)));

    close?.();

    expect(link.list()[0]).toMatchObject({ connected: false, stats: null, reloads: 1 });
  });

  it('say in the trace when a device is held at 30 fps, and when it no longer is', ({ rig: { link, traced, connect } }) => {
    connect(id(1));

    link.receive('stats', report(id(1)));
    link.receive('stats', report(id(1), { fps: 30, pinned30: true }));
    link.receive('stats', report(id(1), { fps: 30, pinned30: true }));
    link.receive('stats', report(id(1), { fps: 60 }));

    expect(traced.filter((line) => line.includes('30 fps'))).toEqual([
      'iPhone · Safari held at 30 fps',
      'iPhone · Safari no longer held at 30 fps',
    ]);
    // A report itself is never traced: one every two seconds per device.
    expect(traced.join('\n')).not.toContain('58');
  });
});

describe('a reload nobody asked for', () => {
  it('is counted on the device, and traced', ({ rig: { link, traced, connect } }) => {
    connect(id(1), { reloaded: true });

    expect(link.list()[0]?.reloads).toBe(1);
    expect(traced).toContain('iPhone · Safari was reloaded by its browser');

    link.receive('hello', hello(id(1), { reloaded: true }));
    expect(link.list()[0]?.reloads).toBe(2);
    link.receive('hello', hello(id(1)));
    expect(link.list()[0]?.reloads).toBe(2);
  });

  it('outlives every launch, and goes with the device once it is forgotten', ({ rig: { link, now, connect } }) => {
    const stream = recorded();
    const close = link.open({ device: id(1), token: TOKEN, address: '192.168.1.20', stream });
    link.receive('hello', hello(id(1), { reloaded: true }));

    now.current = L2;
    link.launch(L2);
    expect(link.list()[0]?.reloads).toBe(1);

    close?.();
    vi.advanceTimersByTime(35_000);
    expect(link.list()).toEqual([]);
    connect(id(1));
    expect(link.list()[0]?.reloads).toBe(0);
  });
});

describe('keeping the link alive', () => {
  it('pings every stream every 15 s', ({ rig: { connect } }) => {
    const stream = connect(id(1));

    vi.advanceTimersByTime(15_000);
    expect(types(stream)).toEqual(['ping']);
    vi.advanceTimersByTime(15_000);
    expect(types(stream)).toEqual(['ping', 'ping']);
  });

  it('ends the streams of a device silent for 60 s, lists it offline, then forgets it', ({ rig: { link, connect } }) => {
    const stream = connect(id(1));

    vi.advanceTimersByTime(55_000);
    expect(stream.ended).toBe(false);
    vi.advanceTimersByTime(5_000);
    expect(stream.ended).toBe(true);
    expect(link.list()).toMatchObject([{ id: id(1), connected: false }]);

    vi.advanceTimersByTime(30_000);
    expect(link.list()).toEqual([]);
  });

  it('keeps a device that posts its status', ({ rig: { link, connect } }) => {
    const stream = connect(id(1));

    for (let i = 0; i < 6; i += 1) {
      vi.advanceTimersByTime(20_000);
      link.receive('status', status(id(1)));
    }

    expect(stream.ended).toBe(false);
  });

  it('lists a device whose stream closed as offline, and back once it reopens', ({ rig: { link } }) => {
    const stream = recorded();
    const close = link.open({ device: id(1), token: TOKEN, address: '192.168.1.20', stream });
    link.receive('hello', hello(id(1)));

    close?.();
    expect(link.list()).toMatchObject([{ connected: false }]);
    link.open({ device: id(1), token: TOKEN, address: '192.168.1.21', stream: recorded() });
    expect(link.list()).toMatchObject([{ connected: true }]);
  });
});

describe('limits', () => {
  it('refuses a 33rd device', ({ rig: { link } }) => {
    for (let n = 1; n <= 32; n += 1) {
      expect(link.open({ device: id(n), token: TOKEN, address: '10.0.0.1', stream: recorded() }))
        .not.toBeNull();
    }

    expect(link.open({ device: id(33), token: TOKEN, address: '10.0.0.1', stream: recorded() }))
      .toBeNull();
  });

  it('refuses a fifth stream for one device', ({ rig: { link } }) => {
    for (let n = 1; n <= 4; n += 1) {
      expect(link.open({ device: id(1), token: TOKEN, address: '10.0.0.1', stream: recorded() }))
        .not.toBeNull();
    }

    expect(link.open({ device: id(1), token: TOKEN, address: '10.0.0.1', stream: recorded() }))
      .toBeNull();
  });

  it('limits a device to 20 messages in 10 s', ({ rig: { link, connect } }) => {
    connect(id(1));
    for (let n = 2; n <= 20; n += 1) {
      expect(link.receive('status', status(id(1)))).toBe('applied');
    }

    expect(link.receive('status', status(id(1)))).toBe('limited');
    vi.advanceTimersByTime(10_000);
    expect(link.receive('status', status(id(1)))).toBe('applied');
  });
});

describe('restarting one device', () => {
  it('reaches that device alone', ({ rig: { link, connect } }) => {
    const first = connect(id(1));
    const second = connect(id(2));

    expect(link.restart(id(1), L1)).toBe(true);

    expect(messages(first)).toEqual([{ v: 1, type: 'launch', launch: L1 }]);
    expect(messages(second)).toEqual([]);
    expect(link.list().map((device) => device.state)).toEqual(['booting', 'running']);
  });

  it('cannot reach a device that is offline', ({ rig: { link } }) => {
    const stream = recorded();
    const close = link.open({ device: id(1), token: TOKEN, address: '192.168.1.20', stream });
    link.receive('hello', hello(id(1)));
    close?.();

    expect(link.restart(id(1), L1)).toBe(false);
    expect(link.restart(id(9), L1)).toBe(false);
  });
});

describe('stopping', () => {
  it('tells every stream, ends it, and forgets every device', ({ rig: { link, connect } }) => {
    const stream = connect(id(1));

    link.stop();

    expect(types(stream)).toEqual(['stopped']);
    expect(stream.ended).toBe(true);
    expect(link.list()).toEqual([]);
  });
});

describe('a change of transport', () => {
  it('tells every stream to reopen under the new scheme, ends it, and forgets every device', ({ rig: { link, now, connect } }) => {
    const phone = connect(id(1));
    const secondTab = recorded();
    link.open({ device: id(1), token: TOKEN, address: '192.168.1.20', stream: secondTab });
    const tablet = connect(id(2));
    now.changes = 0;

    link.reopen('https');

    // Each page comes back on another origin, whose storage holds another
    // device id: the rows it had are nobody's now.
    for (const stream of [phone, secondTab, tablet]) {
      expect(messages(stream)).toEqual([{ v: 1, type: 'reopen', transport: 'https' }]);
      expect(stream.ended).toBe(true);
    }
    expect(link.list()).toEqual([]);
    expect(now.changes).toBe(1);
  });

  it('keeps the link going for the pages that come back', ({ rig: { link, connect } }) => {
    connect(id(1));
    link.reopen('https');

    const back = connect(id(3));

    expect(link.list().map((device) => device.id)).toEqual([id(3)]);
    vi.advanceTimersByTime(15_000);
    expect(types(back)).toEqual(['ping']);
  });
});

describe('a new link', () => {
  it('ends the streams opened with the old token, and forgets their devices', ({ rig: { link, connect } }) => {
    const old = connect(id(1));
    const fresh = recorded();
    link.open({ device: id(2), token: 'newtokennewtokennewtok', address: '192.168.1.21', stream: fresh });
    link.receive('hello', hello(id(2)));

    link.closeOpenedWithout('newtokennewtokennewtok');

    expect(old.ended).toBe(true);
    expect(fresh.ended).toBe(false);
    expect(link.list().map((device) => device.id)).toEqual([id(2)]);
  });
});

describe('a screenshot', () => {
  const frame = pngOf(3, 2);
  const size = { width: 3, height: 2 };

  /** The requests a stream was sent, in order. */
  function requests(stream: RecordedStream): string[] {
    return messages(stream)
      .filter((message) => message['type'] === 'screenshot')
      .map((message) => String(message['request']));
  }

  function lastRequest(stream: RecordedStream): string {
    return requests(stream).at(-1) ?? '';
  }

  it('is asked of every stream of the device, under one request', ({ rig: { link, traced, connect, ask } }) => {
    const first = connect(id(1));
    const secondTab = recorded();
    link.open({ device: id(1), token: TOKEN, address: '192.168.1.20', stream: secondTab });
    const other = connect(id(2));

    ask(id(1));

    expect(requests(first)).toHaveLength(1);
    expect(requests(secondTab)).toEqual(requests(first));
    expect(requests(other)).toEqual([]);
    expect(traced).toContain('screenshot asked of iPhone · Safari');
  });

  it('resolves with the frame its upload brought', async ({ rig: { link, traced, connect, ask } }) => {
    const stream = connect(id(1));
    const asked = ask(id(1));

    const upload = link.screenshotUpload(lastRequest(stream));
    expect(upload?.label).toBe('iPhone · Safari');
    upload?.accept(frame, size);

    await expect(asked).resolves.toEqual({ bytes: frame, width: 3, height: 2 });
    expect(traced).toContain(`screenshot from iPhone · Safari: 3×2, ${frame.length} bytes`);
    // Answered: the request's id is no permission any more.
    expect(link.screenshotUpload(lastRequest(stream))).toBeNull();
  });

  it('is taken by one upload at a time', ({ rig: { link, connect, ask } }) => {
    const stream = connect(id(1));
    ask(id(1));

    expect(link.screenshotUpload(lastRequest(stream))).not.toBeNull();
    expect(link.screenshotUpload(lastRequest(stream))).toBeNull();
  });

  it('is taken by no upload it did not ask for', ({ rig: { link, connect, ask } }) => {
    connect(id(1));
    ask(id(1));

    expect(link.screenshotUpload('Ab3dE6gH9jK2mN5p')).toBeNull();
  });

  it('rejects with what the upload was refused for', async ({ rig: { link, traced, connect, ask } }) => {
    const stream = connect(id(1));
    const asked = ask(id(1));

    link.screenshotUpload(lastRequest(stream))?.refuse('x');

    await expect(asked).rejects.toThrow('x');
    expect(traced).toContain('screenshot from iPhone · Safari failed: x');
  });

  it('joins the one already asked of the device', ({ rig: { connect, ask } }) => {
    const stream = connect(id(1));

    const first = ask(id(1));
    const second = ask(id(1));

    expect(second).toBe(first);
    expect(requests(stream)).toHaveLength(1);
  });

  it('gives up when no upload has begun within 10 s, and the next is asked afresh', async ({ rig: { link, connect, ask } }) => {
    const stream = connect(id(1));
    const asked = ask(id(1));

    vi.advanceTimersByTime(9_999);
    expect(link.screenshotUpload('Ab3dE6gH9jK2mN5p')).toBeNull();
    vi.advanceTimersByTime(1);

    await expect(asked).rejects.toThrow(
      'No frame came back from iPhone · Safari within 10 s. Is the game in front on the device?',
    );
    expect(link.screenshotUpload(requests(stream)[0] ?? '')).toBeNull();
    ask(id(1));
    expect(requests(stream)).toHaveLength(2);
  });

  it('waits for an upload begun in time, however long it takes: the route times it on its own', async ({ rig: { link, connect, ask } }) => {
    const stream = connect(id(1));
    const asked = ask(id(1));

    vi.advanceTimersByTime(9_000);
    const upload = link.screenshotUpload(lastRequest(stream));
    vi.advanceTimersByTime(20_000);
    upload?.accept(frame, size);

    await expect(asked).resolves.toMatchObject(size);
  });

  it('is asked five times in 10 s at most, and a sixth writes nothing', async ({ rig: { link, connect, ask } }) => {
    const stream = connect(id(1));
    for (let n = 0; n < 5; n += 1) {
      const asked = ask(id(1));
      link.screenshotUpload(lastRequest(stream))?.accept(frame, size);
      await asked;
    }

    await expect(link.requestScreenshot(id(1))).rejects.toThrow(
      'Too many screenshots from iPhone · Safari: wait a few seconds.',
    );
    expect(requests(stream)).toHaveLength(5);

    vi.advanceTimersByTime(10_000);
    ask(id(1));
    expect(requests(stream)).toHaveLength(6);
  });

  it('spends nothing of the link’s rate, nor the link of its', async ({ rig: { link, connect, ask } }) => {
    const stream = connect(id(1));
    for (let n = 2; n <= 20; n += 1) link.receive('status', status(id(1)));

    const asked = ask(id(1));
    link.screenshotUpload(lastRequest(stream))?.accept(frame, size);

    await expect(asked).resolves.toMatchObject(size);
    expect(link.receive('status', status(id(1)))).toBe('limited');
  });

  it('is refused at once for a device offline, or one never seen', async ({ rig: { link } }) => {
    const stream = recorded();
    const close = link.open({ device: id(1), token: TOKEN, address: '192.168.1.20', stream });
    link.receive('hello', hello(id(1)));
    close?.();

    await expect(link.requestScreenshot(id(1))).rejects.toThrow('That device is not connected.');
    await expect(link.requestScreenshot(id(9))).rejects.toThrow('That device is not connected.');
    expect(requests(stream)).toEqual([]);
  });

  it('is refused for a device that never said hello', async ({ rig: { link } }) => {
    link.open({ device: id(1), token: TOKEN, address: '192.168.1.20', stream: recorded() });

    await expect(link.requestScreenshot(id(1))).rejects.toThrow('That device is not connected.');
  });

  it.for<[string, (link: DeviceLink) => unknown, string]>([
    ['a launch', (link) => link.launch(L2), 'iPhone · Safari restarted before sending its frame.'],
    ['a restart', (link) => link.restart(id(1), L1), 'iPhone · Safari restarted before sending its frame.'],
    [
      'a change of transport',
      (link) => link.reopen('https'),
      'iPhone · Safari moved to HTTPS before sending its frame.',
    ],
    [
      'a new link',
      (link) => link.closeOpenedWithout('newtokennewtokennewtok'),
      'The device link was renewed before iPhone · Safari sent its frame.',
    ],
    ['a stop', (link) => link.stop(), 'The device server stopped before iPhone · Safari sent its frame.'],
  ])('ends with %s, in its own words', async ([_name, end, words], { rig: { link, traced, connect, ask } }) => {
    connect(id(1));
    const asked = ask(id(1));

    end(link);

    await expect(asked).rejects.toThrow(words);
    expect(traced).toContain(`screenshot from iPhone · Safari failed: ${words}`);
  });

  it('ends when the device’s last stream does', async ({ rig: { link, ask } }) => {
    const stream = recorded();
    const close = link.open({ device: id(1), token: TOKEN, address: '192.168.1.20', stream });
    link.receive('hello', hello(id(1)));
    const asked = ask(id(1));

    close?.();

    await expect(asked).rejects.toThrow('iPhone · Safari went away before sending its frame.');
  });

  it('ends while its upload is on its way, which then settles nothing', async ({ rig: { link, connect, ask } }) => {
    const stream = connect(id(1));
    const asked = ask(id(1));
    const upload = link.screenshotUpload(lastRequest(stream));

    link.launch(L2);
    upload?.accept(frame, size);

    await expect(asked).rejects.toThrow('iPhone · Safari restarted before sending its frame.');
  });

  it('is left alone by a launch that reaches another device', async ({ rig: { link, connect, ask } }) => {
    const stream = connect(id(1));
    const asked = ask(id(1));
    connect(id(2));

    link.restart(id(2), L1);
    link.screenshotUpload(lastRequest(stream))?.accept(frame, size);

    await expect(asked).resolves.toMatchObject(size);
  });
});
