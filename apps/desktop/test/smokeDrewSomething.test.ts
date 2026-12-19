import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fixedId } from '@three-studio/core';
import type { ViewportState } from '@three-studio/editor/services/viewportState';
import { afterEach, describe, expect, it } from 'vitest';

/*
 * CI's boot check asks the viewport service's store whether the viewport drew,
 * through `scripts/smoke-drew-something.js` — a script that is only text here,
 * run inside the page by the smoke harness. Neither the typecheck nor a test
 * ever read it: when the store's `error` became `rendererError`, every local
 * check stayed green, and CI called a renderer that drew six calls on WebGL2
 * `renderer-failed`, since `undefined !== null`.
 *
 * So the script runs here against a store of the real state's type, as the page
 * would run it: `window.__studioServices.viewport.store` is the store — every
 * field written out below, so a field renamed or added there breaks the
 * typecheck here —, and the canvas is the one
 * `document.querySelector` finds. Its waits are cut short, so that a verdict
 * reached only after thirty seconds of polling comes at once.
 */

const SCRIPT = readFileSync(new URL('../scripts/smoke-drew-something.js', import.meta.url), 'utf8');

/** The state a window starts with. */
const INITIAL: ViewportState = {
  backend: null,
  rendererError: null,
  fps: 0,
  drawCalls: 0,
  triangles: 0,
  flySpeed: 10,
  fallbackLighting: false,
  animated: false,
  tool: fixedId('viewportTool', 'translate'),
  gizmo: null,
  transformSpace: 'world',
  pivotMode: 'pivot',
  snapEnabled: false,
  showGizmos: true,
  showGrid: true,
  showStats: true,
  showPhysicsDebug: false,
};

/** What the script reads of the store, its `getState`, over the state a test shows it. */
const viewport = {
  state: INITIAL,
  store: { getState: (): ViewportState => viewport.state },
};

const show = (state: Partial<ViewportState>): void => {
  viewport.state = { ...INITIAL, ...state };
};

/** What the script hands back, read by the tests' matchers rather than taken for a shape. */
async function verdictOf(canvas: { width: number; height: number } | null = { width: 706, height: 658 }): Promise<unknown> {
  const sandbox = {
    window: { __studioServices: { viewport: { store: viewport.store } } },
    document: { querySelector: () => canvas },
    setTimeout: (callback: () => void) => setImmediate(callback),
  };
  const verdict: unknown = await runInNewContext(SCRIPT, sandbox);
  return verdict;
}

afterEach(() => {
  viewport.state = INITIAL;
});

describe("CI's verdict on the viewport", () => {
  it('is ok for a renderer that draws', async () => {
    show({ backend: 'webgl', rendererError: null, drawCalls: 6, triangles: 45, fps: 7 });
    expect(await verdictOf()).toMatchObject({ verdict: 'ok', drawCalls: 6 });
  });

  it('is renderer-failed for a renderer that failed to start', async () => {
    show({ rendererError: 'No available adapters.', drawCalls: 0 });
    expect(await verdictOf()).toMatchObject({ verdict: 'renderer-failed' });
  });

  it('is drew-nothing for a renderer that ran and drew nothing', async () => {
    show({ rendererError: null, drawCalls: 0 });
    expect(await verdictOf()).toMatchObject({ verdict: 'drew-nothing' });
  });
});
