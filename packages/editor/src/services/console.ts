import { formatLogArgs } from '@three-studio/core';
import { createStore } from 'zustand';
import type { ReadonlyStore } from './store';

export type LogLevel = 'log' | 'warn' | 'error';

/**
 * Where a line was logged, when not in this window: a device on the network,
 * by its id and the label its row shows.
 *
 * A line from a phone has to say so, and in a way its page cannot imitate. A
 * page can print `[iPhone]` at the start of its text; it cannot set a source,
 * which only the device server's lines carry.
 */
export interface LogSource {
  readonly id: string;
  readonly label: string;
}

export interface LogEntry {
  readonly id: number;
  readonly level: LogLevel;
  readonly text: string;
  readonly at: number;
  /** Consecutive identical messages are folded into one row. */
  readonly count: number;
  /** `null` for this window: the editor, its Play, its scripts. */
  readonly source: LogSource | null;
}

/** A line as it arrives, possibly folded already. */
export interface LogLine {
  readonly level: LogLevel;
  readonly text: string;
  readonly count: number;
}

export interface ConsoleState {
  readonly entries: readonly LogEntry[];
  readonly levels: Readonly<Record<LogLevel, boolean>>;
}

/**
 * A piece of code the kernel calls on a module's behalf — a command, a menu
 * section, a toolbar item, a helper —, named as its registry names it: what a
 * fault says.
 */
export interface Contribution {
  /** What it is: `command`, `menu section`, `helper`. */
  readonly kind: string;
  readonly id: string;
}

/** The Console's lines: this window's, and the devices' as the device server relays them. */
export interface ConsoleService {
  readonly store: ReadonlyStore<ConsoleState>;
  /** A line of this window's. */
  append(level: LogLevel, text: string): void;
  /**
   * A batch of lines from one source, in one change. Line by line, a batch
   * of a hundred would copy the whole list a hundred times, and draw the
   * panel as often.
   */
  appendMany(source: LogSource | null, lines: readonly LogLine[]): void;
  clear(): void;
  /** Every device's lines, in one change; this window's own stay, in order. */
  clearDeviceEntries(): void;
  toggleLevel(level: LogLevel): void;
  /**
   * Mirrors the page's console into the Console panel until the function it
   * returns is called.
   *
   * Scripts run in the renderer, so their output already goes to devtools — but
   * an author working in the editor should not have to open devtools to see why
   * their script did nothing. The original console is still called, so devtools
   * keeps working as usual. The root calls it before the first render, so
   * nothing logged during start-up is missed.
   */
  capture(): () => void;
  /**
   * Says once for the window, naming it, that a contribution's code threw;
   * later throws of the same one say nothing.
   *
   * Once, because most of the kernel's calls into a contribution repeat: a
   * command's verdict is asked at every render of a bar, a helper each frame,
   * a decoration for every row on screen. A throw said each time would bury
   * the Console under one fault, and push out the lines that would explain it.
   * Through `console.error`, which `capture` mirrors here, so devtools shows
   * the stack as well; and here by itself until then, for a module's service
   * that throws as it is made, before the root captures anything.
   */
  fault(contribution: Contribution, error: unknown): void;
}

/** Bounded so a script logging every frame cannot exhaust memory. */
const MAX_ENTRIES = 500;

export function createConsoleService(): ConsoleService {
  const store = createStore<ConsoleState>()(() => ({
    entries: [],
    levels: { log: true, warn: true, error: true },
  }));
  const { getState: get, setState: set } = store;
  let nextId = 1;
  /** The contributions already said to have thrown, by kind and id. */
  const faulted = new Set<string>();
  let capturing = false;

  /*
   * `entries` with `lines` after them, each folded into the line before it
   * when it repeats it — collapsing repeats is what keeps a per-frame log
   * readable, and is what both Unity and the browser console do. Only within
   * one source: the same words from the editor and from a phone, or from two
   * phones, are different facts.
   */
  const appendMany = (source: LogSource | null, lines: readonly LogLine[]): void => {
    if (lines.length === 0) return;
    const next = [...get().entries];
    const at = Date.now();
    for (const { level, text, count } of lines) {
      const last = next.at(-1);
      if (
        last &&
        last.level === level &&
        last.text === text &&
        (last.source?.id ?? null) === (source?.id ?? null)
      ) {
        next[next.length - 1] = { ...last, count: last.count + count, at };
      } else {
        next.push({ id: nextId++, level, text, at, count, source });
      }
    }
    set({ entries: next.length > MAX_ENTRIES ? next.slice(-MAX_ENTRIES) : next });
  };
  const append = (level: LogLevel, text: string): void => appendMany(null, [{ level, text, count: 1 }]);

  return {
    store,
    append,
    appendMany,
    clear: () => set({ entries: [] }),
    clearDeviceEntries: () => {
      const { entries } = get();
      if (entries.some((entry) => entry.source !== null)) {
        set({ entries: entries.filter((entry) => entry.source === null) });
      }
    },
    toggleLevel: (level) => set({ levels: { ...get().levels, [level]: !get().levels[level] } }),
    fault: ({ kind, id }, error) => {
      const key = `${kind}\n${id}`;
      if (faulted.has(key)) return;
      faulted.add(key);
      const line = [`The ${kind} ${id} threw; said once for this window:`, error];
      console.error(...line);
      if (!capturing) append('error', formatLogArgs(line));
    },
    capture: () => {
      capturing = true;
      const hooked = (['log', 'info', 'warn', 'error'] as const).map((method) => {
        const original = console[method];
        // `info` is a message like any other: the Console has three levels, and
        // a script's `console.info` reaches it from a phone, so it must from
        // Play too. `debug` stays out, for the probes that log every event to
        // devtools alone.
        const level: LogLevel = method === 'info' ? 'log' : method;
        console[method] = (...args: unknown[]) => {
          original.apply(console, args);
          append(level, formatLogArgs(args));
        };
        return () => {
          console[method] = original;
        };
      });
      const onError = (event: ErrorEvent): void => append('error', event.message);
      const onRejection = (event: PromiseRejectionEvent): void =>
        append('error', `Unhandled rejection: ${formatLogArgs([event.reason])}`);
      window.addEventListener('error', onError);
      window.addEventListener('unhandledrejection', onRejection);
      return () => {
        capturing = false;
        for (const restore of hooked) restore();
        window.removeEventListener('error', onError);
        window.removeEventListener('unhandledrejection', onRejection);
      };
    },
  };
}
