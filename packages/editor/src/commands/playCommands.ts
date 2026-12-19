import { fixedId } from '@three-studio/core';
import type { PlayState } from '../services/play';
import { keepTunedValues } from '../viewport/PlaySession';
import { defineCommand, type Command, type EditorContext } from './command';

/*
 * Entering and leaving play mode.
 *
 * Nothing here touches the dock. Bringing the Viewport forward is a *reaction*
 * to the game starting, and it lives in `shell/panelFocus.ts`.
 *
 * **No toggle.** The first plan for these commands named `startPlay`,
 * `stopPlay` and `togglePlay`, written from the file's exports rather than from
 * its callers. `togglePlay` had none, and once `play` and `stop` each carry a
 * `can()` there is nothing left for it to do: the toolbar's first button asks
 * which of the two applies — it has to, since it also picks the icon — and a
 * palette shows whichever one can act. Shift+Esc only stops, so it names `stop`
 * rather than wanting a toggle.
 *
 * Pause is the exception, and a toggle on purpose: one key and one button, lit
 * while paused, as in Godot and Unity, whose word follows the state as Play and
 * Stop's does. Pressing a key to pause and hunting for another to resume would
 * be a riddle at the moment the game has stopped moving.
 *
 * Play Full Screen is a second way in, not a mode of the first: the same game,
 * with the Viewport's stage holding the whole screen until the session ends.
 */

/** Where the transport stands, read now from the window's play service. */
function stateIn(ctx: EditorContext): PlayState {
  return ctx.services.play.store.getState().playState;
}

export const play = defineCommand({
  id: fixedId('command', 'play'),
  label: () => 'Play',
  can: (ctx) => stateIn(ctx) === 'stopped',
  run: (ctx) => ctx.services.play.play(),
});

/**
 * The Viewport's stage takes the whole screen, the edit tools left behind,
 * and leaving it ends the session — Unreal's way, on Shift+Esc rather than
 * its Esc, so the game keeps Esc for its own menus. See `usePlayFullScreen`
 * in `ViewportPanel`.
 */
export const playFullScreen = defineCommand({
  id: fixedId('command', 'playFullScreen'),
  label: () => 'Play Full Screen',
  can: (ctx) => stateIn(ctx) === 'stopped',
  run: (ctx) => ctx.services.play.play({ fullScreen: true }),
});

/** Paused counts as running: it is Stop that gets you out of either. */
export const stop = defineCommand({
  id: fixedId('command', 'stop'),
  /*
   * Ends a test, in the Viewport or full screen. Unreal stops Play on Esc, and
   * teams whose games use Esc for a menu move it to Shift+Esc, as Lyra does.
   * That is the key here from the start: plain Esc frees the mouse in the panel,
   * and in full screen it is the game's.
   */
  keys: ['Shift+Escape'],
  label: () => 'Stop',
  can: (ctx) => stateIn(ctx) !== 'stopped',
  run: (ctx) => ctx.services.play.stop(),
});

export const togglePause = defineCommand({
  id: fixedId('command', 'togglePause'),
  /*
   * Pause and Step, on Godot's keys. On a Mac keyboard F9 and F10 are media keys
   * unless fn is held or the system's setting gives the function keys back — as
   * for VS Code's F9 and F10 — and the tooltips name them as engraved.
   */
  keys: ['F9'],
  label: (ctx) => (stateIn(ctx) === 'paused' ? 'Resume' : 'Pause'),
  can: (ctx) => stateIn(ctx) !== 'stopped',
  run: (ctx) => ctx.services.play.togglePause(),
  // Lit while paused, as the transport's button has always been.
  checked: (ctx) => stateIn(ctx) === 'paused',
});

/** One fixed step of the simulation, which the frame loop takes at its next frame. */
export const stepFrame = defineCommand({
  id: fixedId('command', 'stepFrame'),
  keys: ['F10'],
  label: () => 'Step One Frame',
  can: (ctx) => stateIn(ctx) === 'paused',
  run: (ctx) => ctx.services.play.requestStep(),
});

/**
 * The values tuned during Play, written into the scene as one undo step.
 * Offered at Stop by a toast, and here until the next Play or another scene,
 * so the toast is not the only way to it: Unreal's Keep Simulation Changes.
 */
export const keepTuning = defineCommand({
  id: fixedId('command', 'keepTuning'),
  label: () => 'Keep Tuned Values',
  writesScene: true,
  can: (ctx) => ctx.services.play.hasTuning(),
  run: (ctx) => keepTunedValues(ctx.registries, ctx.services),
});

export const PLAY_COMMANDS: readonly Command[] = [
  play,
  playFullScreen,
  stop,
  togglePause,
  stepFrame,
  keepTuning,
];
