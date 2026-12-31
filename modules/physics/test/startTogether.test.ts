import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { physicsRig, standInForTheBrowser, takeTheBrowserBack, withBody } from './rig';

/*
 * Two worlds asking for the solver at once, in a page where it has not started:
 * a file of its own, since a page starts it once. The second start replaced the
 * first one's memory, and the first world threw at its next step.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

it('two worlds that ask at once wait for one start, and each drops its own ball', async () => {
  const instantiate = vi.spyOn(WebAssembly, 'instantiate');
  const balls = [withBody('sphere', [0, 5, 0]), withBody('sphere', [0, 5, 0])];

  const rigs = await Promise.all(balls.map((ball) => physicsRig([ball])));
  for (const rig of rigs) rig.run(0.5);

  // Half a second of fall is 1.2 m.
  balls.forEach((ball, i) => expect(rigs[i]?.solved(ball.entity.id).position.y).toBeCloseTo(3.8, 0));
  expect(instantiate).toHaveBeenCalledTimes(1);
});
