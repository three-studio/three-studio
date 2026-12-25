import { createEntity, simulationFixedRate } from '@three-studio/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { settingsWith } from '../../core/test/fixtures';
import { Behaviour } from '../src/scripting/ScriptHost';
import { standInForTheBrowser, takeTheBrowserBack, withScript, worldRig } from './worldRig';

/*
 * The editor's Step moves the game exactly one tick of the project's step.
 *
 * It advanced the runtime's own 1/60 whatever the project said: at 30 Hz every
 * other press ran no tick, and at 120 Hz every press ran two.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

describe('Step', () => {
  it("advances one tick of the project's step, whatever the last frame left over", async () => {
    let ticks = 0;
    class Ticker extends Behaviour {
      override onFixedUpdate() {
        ticks += 1;
      }
    }
    const { world } = await worldRig([withScript(createEntity('Ticker', []), Ticker)], settingsWith([simulationFixedRate, '50']));
    expect(world.fixedStep).toBe(1 / 50);

    // Where the old 1/60 ran none.
    world.frame(world.fixedStep);
    expect(ticks).toBe(1);

    // Less than a tick, left over for the next frame…
    world.frame(1 / 120);
    expect(ticks).toBe(1);

    // …which still makes a Step one tick.
    world.frame(world.fixedStep);
    expect(ticks).toBe(2);
  });
});
