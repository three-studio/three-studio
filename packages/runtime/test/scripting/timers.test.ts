import { createEntity } from '@three-studio/core';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Behaviour } from '../../src/scripting/ScriptHost';
import type { World } from '../../src/world/World';
import { standInForTheBrowser, takeTheBrowserBack, withScript, worldRig } from '../worldRig';

/*
 * `wait` and `repeat` count the seconds of the game, which its frames bring:
 * what holds the frames, or slows them, holds and slows a script's timers.
 *
 * They were the page's `setTimeout` and `setInterval`, in milliseconds where
 * everything else a script is told is in seconds: a door opened in a paused
 * game, and a Step moved everything but what a script waited for.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A world where one script, `Timed` on `Holder`, does `start` as it starts, then writes each of its updates into `log`. */
async function timed(log: string[], start: (script: Timers) => void): Promise<World> {
  class Timed extends Timers {
    override onStart() {
      start(this);
    }

    override onUpdate() {
      log.push('update');
    }
  }
  const { world } = await worldRig([withScript(createEntity('Holder'), Timed)]);
  return world;
}

/** Its two timers, which only a script may call, given to a test. */
class Timers extends Behaviour {
  after(seconds: number, callback: () => void): void {
    this.wait(seconds, callback);
  }

  every(seconds: number, callback: () => void): () => void {
    return this.repeat(seconds, callback);
  }
}

/** What was written since the last time this was asked, the updates left out. */
function called(log: string[]): string[] {
  return log.splice(0).filter((line) => line !== 'update');
}

describe('a script’s timers', () => {
  it('call back once, when that many seconds of the game have passed', async () => {
    const log: string[] = [];
    const world = await timed(log, (script) => script.after(0.5, () => log.push('waited')));

    world.frame(0.25);
    expect(called(log)).toEqual([]);
    world.frame(0.25);
    expect(called(log)).toEqual(['waited']);
    world.frame(10);
    expect(called(log)).toEqual([]);
  });

  it('stand still while no frame runs, whatever the page’s clock says', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
    const log: string[] = [];
    const world = await timed(log, (script) => {
      script.after(0.5, () => log.push('waited'));
      script.every(0.5, () => log.push('repeated'));
    });

    vi.advanceTimersByTime(60_000);
    // A time scale of 0: frames, and no time.
    world.frame(0);
    expect(called(log)).toEqual([]);

    world.frame(0.5);
    expect(called(log)).toEqual(['waited', 'repeated']);
  });

  it('call back in the order they are due, those due together in the order they were asked for', async () => {
    const log: string[] = [];
    const world = await timed(log, (script) => {
      script.after(0.5, () => log.push('second'));
      script.after(0.25, () => log.push('first'));
      script.every(0.5, () => log.push('third'));
      script.after(2, () => log.push('later'));
    });

    world.frame(1);

    expect(called(log)).toEqual(['first', 'second', 'third']);
  });

  it('call back at the next frame for no time, or less, before the script’s own update', async () => {
    const log: string[] = [];
    const world = await timed(log, (script) => {
      script.after(0, () => log.push('at once'));
      script.after(-1, () => log.push('before'));
    });
    expect(log).toEqual([]);

    world.frame(0.25);

    expect(log).toEqual(['at once', 'before', 'update']);
  });

  it('leave what a callback starts to the next frame', async () => {
    const log: string[] = [];
    const world = await timed(log, (script) =>
      script.after(0.25, () => {
        log.push('first');
        script.after(0, () => log.push('second'));
      }),
    );

    world.frame(1);
    expect(called(log)).toEqual(['first']);
    world.frame(0.25);
    expect(called(log)).toEqual(['second']);
  });

  it('repeat on the beat they were asked for, though no frame falls on it', async () => {
    const log: string[] = [];
    const world = await timed(log, (script) => void script.every(0.375, () => log.push('beat')));

    const beats: number[] = [];
    for (let frame = 1; frame <= 6; frame += 1) {
      world.frame(0.25);
      if (called(log).length > 0) beats.push(frame * 0.25);
    }

    // Due at 0.375, 0.75, 1.125 and 1.5.
    expect(beats).toEqual([0.5, 0.75, 1.25, 1.5]);
  });

  it('repeat once in a frame that took several beats, and catch up none of them', async () => {
    const log: string[] = [];
    const world = await timed(log, (script) => void script.every(0.25, () => log.push('beat')));

    world.frame(1.125);
    expect(called(log)).toEqual(['beat']);
    // A whole beat after the slow frame.
    world.frame(0.125);
    expect(called(log)).toEqual([]);
    world.frame(0.125);
    expect(called(log)).toEqual(['beat']);
  });

  it('repeat every frame for no time', async () => {
    const log: string[] = [];
    const world = await timed(log, (script) => void script.every(0, () => log.push('beat')));

    world.frame(0.25);
    world.frame(0.25);

    expect(log).toEqual(['beat', 'update', 'beat', 'update']);
  });

  it('stop repeating when told, by their own callback or by another due in the same frame', async () => {
    const log: string[] = [];
    const world = await timed(log, (script) => {
      const own = script.every(0.25, () => {
        log.push('own');
        own();
      });
      script.after(0.25, () => other());
      const other = script.every(0.25, () => log.push('other'));
    });

    world.frame(0.25);
    world.frame(0.25);

    expect(called(log)).toEqual(['own']);
  });

  it('go with the script', async () => {
    const log: string[] = [];
    const world = await timed(log, (script) => {
      script.after(0.5, () => log.push('waited'));
      script.after(0.25, () => script.entity.destroy());
    });

    world.frame(0.25);
    expect(world.document.entities.size).toBe(0);
    world.frame(1);

    expect(called(log)).toEqual([]);
  });

  it('disable the script when a callback throws, as a hook that throws does, and say so once', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    const log: string[] = [];
    const world = await timed(log, (script) => {
      script.every(0.25, () => {
        throw new Error('Broken.');
      });
      script.after(0.25, () => log.push('waited'));
    });

    world.frame(0.25);
    world.frame(0.25);

    expect(log).toEqual([]);
    expect(world.warnings).toContain('Holder/Timed failed in repeat: Broken.');
    expect(said).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['wait', 'the function first, as before', [() => {}, 500]],
    ['repeat', 'the function first, as before', [() => {}, 500]],
    ['wait', 'a time that is no number', ['0.5', () => {}]],
    ['wait', 'a time that never comes', [Infinity, () => {}]],
    ['repeat', 'nothing to do', [0.5]],
  ] as const)('refuse %s with %s, and say how it is written', async (name, _what, given) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    class Old extends Behaviour {
      override onStart() {
        Reflect.apply(name === 'wait' ? this.wait : this.repeat, this, given);
      }
    }

    const { world } = await worldRig([withScript(createEntity('Holder'), Old)]);

    expect(world.warnings).toContain(
      `Holder/Old failed in onStart: ${name} takes the seconds first, then what to do: this.${name}(0.5, () => …)`,
    );
  });
});
