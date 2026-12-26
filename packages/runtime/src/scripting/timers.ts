import { takeOut } from '@three-studio/core';

/** What guards a script's hooks, under which its callbacks run too: a throw disables the script and names it. */
export interface TimerGuard {
  run(hook: string, call: () => void, arg: undefined): void;
}

interface Timer {
  /** When it calls back next, on its script's clock. */
  due: number;
  /** Seconds between two calls; `null` for the one of a `wait`. */
  readonly every: number | null;
  readonly callback: () => void;
  stopped: boolean;
}

/**
 * What one script waits for, in seconds of the game: its clock is what the
 * frames have brought since its first timer, so whatever holds them — Pause, a
 * page nobody looks at, a solver starting — holds it, the time scale slows it
 * and a Step moves it.
 *
 * Kept in the order they are due, so that a frame with nothing due costs one
 * comparison, and makes nothing.
 */
export class ScriptTimers {
  private now = 0;
  private readonly pending: Timer[] = [];

  /** Calls `callback` once `seconds` have passed, and every `every` seconds from there. What it returns stops it. */
  start(seconds: number, every: number | null, callback: () => void): () => void {
    const timer: Timer = { due: this.now + seconds, every, callback, stopped: false };
    this.file(timer);
    return () => {
      // Told as well as taken out: one due in this very frame is out already,
      // waiting its turn.
      timer.stopped = true;
      takeOut(this.pending, [timer]);
    };
  }

  /** A frame of `delta` seconds: calls back what is due by its end, in the order it was. */
  advance(delta: number, guard: TimerGuard): void {
    this.now += delta;
    const first = this.pending[0];
    if (first === undefined || first.due > this.now) return;

    // Taken out together: what a callback starts, for no time included, waits
    // for the next frame, where a `wait(0)` that asks for another would never
    // let this one end.
    const later = this.pending.findIndex(({ due }) => due > this.now);
    for (const timer of this.pending.splice(0, later < 0 ? this.pending.length : later)) {
      if (timer.stopped) continue;
      if (timer.every !== null) {
        // From when it was due rather than from now, which would lose at each
        // call what the frame ran over; from now once a whole beat was missed,
        // since calling back for each would make a slow frame slower.
        const next = timer.due + timer.every;
        timer.due = next > this.now ? next : this.now + timer.every;
        this.file(timer);
      }
      guard.run(timer.every === null ? 'wait' : 'repeat', timer.callback, undefined);
    }
  }

  /** After those due before it, and after those due with it: the order they were asked for. */
  private file(timer: Timer): void {
    let at = this.pending.length;
    while (at > 0 && (this.pending[at - 1]?.due ?? 0) > timer.due) at -= 1;
    this.pending.splice(at, 0, timer);
  }
}
