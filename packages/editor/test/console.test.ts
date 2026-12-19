import { afterEach, describe, expect, it, vi } from 'vitest';
import { createConsoleService, type LogEntry, type LogLevel, type LogSource } from '../src/services/console';

/*
 * The Console's lines, this window's and the devices'. A line says where it
 * was logged, and repeats fold only within one source: the same words from
 * the editor and from a phone are two different facts.
 */

const IPHONE: LogSource = { id: 'phone0001', label: 'iPhone · Safari' };
const ANDROID: LogSource = { id: 'phone0002', label: 'Android · Chrome' };

function makeConsole() {
  const service = createConsoleService();
  return {
    service,
    entries: () => service.store.getState().entries,
    /** A line from a device, as the device server relays it. */
    from: (source: LogSource, level: LogLevel, text: string) => service.appendMany(source, [{ level, text, count: 1 }]),
    read: () =>
      service.store.getState().entries.map(({ level, text, count, source }: LogEntry) => ({
        level,
        text,
        count,
        from: source?.label ?? null,
      })),
  };
}

describe('the Console', () => {
  it('folds a line logged again right after itself, as it always has', () => {
    const { service, read } = makeConsole();
    service.append('log', 'tick');
    service.append('log', 'tick');
    service.append('warn', 'tick');

    expect(read()).toEqual([
      { level: 'log', text: 'tick', count: 2, from: null },
      { level: 'warn', text: 'tick', count: 1, from: null },
    ]);
  });

  it('keeps the same line apart when it comes from the editor and from a device', () => {
    const { service, from, read } = makeConsole();
    service.append('log', 'ready');
    from(IPHONE, 'log', 'ready');

    expect(read()).toEqual([
      { level: 'log', text: 'ready', count: 1, from: null },
      { level: 'log', text: 'ready', count: 1, from: 'iPhone · Safari' },
    ]);
  });

  it('keeps the same line apart when it comes from two devices', () => {
    const { from, read } = makeConsole();
    from(IPHONE, 'log', 'ready');
    from(ANDROID, 'log', 'ready');
    from(ANDROID, 'log', 'ready');

    expect(read()).toEqual([
      { level: 'log', text: 'ready', count: 1, from: 'iPhone · Safari' },
      { level: 'log', text: 'ready', count: 2, from: 'Android · Chrome' },
    ]);
  });

  it('takes a device’s batch in one change, folding into the last line from it', () => {
    const { service, from, read } = makeConsole();
    from(IPHONE, 'warn', 'careful');
    let changes = 0;
    const unsubscribe = service.store.subscribe(() => {
      changes += 1;
    });

    service.appendMany(IPHONE, [
      { level: 'warn', text: 'careful', count: 2 },
      { level: 'log', text: 'a', count: 1 },
      { level: 'error', text: 'boom', count: 4 },
    ]);
    unsubscribe();

    expect(changes).toBe(1);
    expect(read()).toEqual([
      { level: 'warn', text: 'careful', count: 3, from: 'iPhone · Safari' },
      { level: 'log', text: 'a', count: 1, from: 'iPhone · Safari' },
      { level: 'error', text: 'boom', count: 4, from: 'iPhone · Safari' },
    ]);
  });

  it('keeps the newest 500 lines', () => {
    const { service, entries } = makeConsole();
    const lines = Array.from({ length: 600 }, (_, i) => ({
      level: 'log' as const,
      text: `line ${i}`,
      count: 1,
    }));

    service.appendMany(ANDROID, lines);

    expect(entries()).toHaveLength(500);
    expect(entries()[0]?.text).toBe('line 100');
    expect(entries().at(-1)?.text).toBe('line 599');
    expect(new Set(entries().map((entry) => entry.id)).size).toBe(500);
  });

  it('changes nothing for a batch with no line', () => {
    const { service, entries } = makeConsole();
    service.append('log', 'kept');
    const before = entries();

    service.appendMany(IPHONE, []);

    expect(entries()).toBe(before);
  });

  it('lets go of every device’s lines in one change, keeping the editor’s in order', () => {
    const { service, from, read } = makeConsole();
    service.append('log', 'Launched “Level”');
    from(IPHONE, 'log', 'ready');
    service.append('warn', 'compiled with warnings');
    from(ANDROID, 'log', 'ready');
    service.append('error', 'boom');
    let changes = 0;
    const stop = service.store.subscribe(() => {
      changes += 1;
    });

    service.clearDeviceEntries();
    stop();

    expect(read()).toEqual([
      { level: 'log', text: 'Launched “Level”', count: 1, from: null },
      { level: 'warn', text: 'compiled with warnings', count: 1, from: null },
      { level: 'error', text: 'boom', count: 1, from: null },
    ]);
    expect(changes).toBe(1);
  });

  it('changes nothing when letting go of devices’ lines it does not hold', () => {
    const { service, entries } = makeConsole();
    service.append('log', 'kept');
    const before = entries();

    service.clearDeviceEntries();

    expect(entries()).toBe(before);
  });
});

describe('the capture', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('mirrors the page console into the Console until it is undone, devtools still told', () => {
    vi.stubGlobal('window', new EventTarget());
    const told = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const informed = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { service, read } = makeConsole();

    const stop = service.capture();
    console.warn('careful', 3);
    console.info('noted');
    window.dispatchEvent(Object.assign(new Event('error'), { message: 'boom' }));
    stop();
    console.warn('unheard');
    window.dispatchEvent(Object.assign(new Event('error'), { message: 'unheard' }));

    expect(read()).toEqual([
      { level: 'warn', text: 'careful 3', count: 1, from: null },
      { level: 'log', text: 'noted', count: 1, from: null },
      { level: 'error', text: 'boom', count: 1, from: null },
    ]);
    expect(told.mock.calls).toEqual([['careful', 3], ['unheard']]);
    told.mockRestore();
    informed.mockRestore();
  });
});
