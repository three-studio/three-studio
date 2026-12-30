import { describeDeviceStats, type DeviceStats } from '@three-studio/devices/core';
import type { StatsView } from './overlay';
import { createFrameWindow, readRenderer, type PlayerRenderer } from './stats';

/* What is read off the frames the player draws: the page's numbers, and a screenshot when one is asked for. */

export interface FramesIo {
  /** Calls `listener` in every frame the page draws, until the function it returns is called. */
  onFrame: (listener: (time: number) => void) => () => void;
  /** Draws the page's numbers in its corner; `null` takes them away. */
  stats: (view: StatsView | 'measuring' | null) => void;
  /**
   * Reads the canvas the player draws into, as it is when called; the promise
   * is its encoding as a PNG, or `null` when the browser could not make one.
   */
  capture: (renderer: PlayerRenderer) => Promise<Blob | null>;
  /** Posts a frame under the request it answers. Resolves the answer's status, or `0` when none came. */
  upload: (request: string, image: Blob) => Promise<number>;
  log: (line: string) => void;
}

export interface Frames {
  /** Reads the player's frames from now on. Once: a page runs one player. */
  start: (renderer: PlayerRenderer) => void;
  /** The page is back: its next frames are a page coming back, not yet the game's. */
  restart: () => void;
  /** Whether the page's numbers are drawn in its corner, as the server's options say. */
  show: (on: boolean) => void;
  /** Takes a screenshot in the next frame the player draws. One after another replaces it: the server no longer waits for that one. */
  shoot: (request: string) => void;
  /** A hidden page draws no frame to read: the server says so in 10 s. */
  hidden: () => void;
  stop: () => void;
}

/** What the corner says under the numbers when the page is held at 30 fps. */
const HELD_30_WARNING = 'Held at 30 fps — power saving?';

function viewOf(stats: DeviceStats): StatsView {
  const { pace, scene, pixels } = describeDeviceStats(stats);
  return { lines: [pace, scene, pixels], warning: stats.pinned30 ? HELD_30_WARNING : null };
}

/** `report` is given the page's numbers, every 2 s. */
export function createFrames(io: FramesIo, report: (stats: DeviceStats) => void): Frames {
  const measured = createFrameWindow();
  let stopFrames: (() => void) | null = null;
  let stopped = false;
  let showing = false;
  /** What the corner said last, so that it comes back as it was when shown again. */
  let view: StatsView | null = null;
  /** The screenshot asked for; `null` when none is. */
  let armed: string | null = null;

  const measure = (renderer: PlayerRenderer, time: number): void => {
    const sample = measured.frame(time);
    if (sample === null) return;
    const stats: DeviceStats = { ...sample, ...readRenderer(renderer) };
    view = viewOf(stats);
    if (showing) io.stats(view);
    report(stats);
  };

  /**
   * The frame the player has just drawn, copied for the screenshot asked for.
   *
   * Here, in the client's frame callback, and nowhere else: the player's loop
   * runs before this one in every frame, so the canvas holds the frame just
   * drawn and not yet shown — the one moment WebGL still keeps it, since three
   * asks it to keep nothing past the page's compositing. WebGPU keeps it until
   * the next frame begins, so the same moment does for both.
   */
  const capture = (renderer: PlayerRenderer, request: string): void => {
    const { width, height } = renderer.domElement;
    const encoding = io.capture(renderer);
    // Copying the canvas stalls this frame on a phone: the measure starts
    // over rather than count it, as it does when the page comes back.
    measured.restart();
    void encoding.then(async (image) => {
      // The page restarts, or goes elsewhere: the server gave up on it already.
      if (stopped) return;
      if (image === null) {
        io.log('Screenshot failed: the browser could not encode the frame.');
        return;
      }
      // Whether linked or not: the request came down the stream, and its id
      // is the upload's permission.
      const status = await io.upload(request, image);
      if (status === 204) io.log(`Screenshot sent (${width}×${height}).`);
      else if (status === 0) io.log('Screenshot lost on the way.');
      else io.log(`Screenshot refused (${status}).`);
    });
  };

  return {
    start(renderer) {
      if (stopFrames !== null) return;
      stopFrames = io.onFrame((time) => {
        if (stopped) return;
        const request = armed;
        armed = null;
        if (request === null) measure(renderer, time);
        else capture(renderer, request);
      });
    },
    restart: () => measured.restart(),
    show(on) {
      // Every stream opens with the options, so only a change is one.
      if (on === showing) return;
      showing = on;
      io.log(on ? 'Stats on screen.' : 'Stats off screen.');
      io.stats(on ? (view ?? 'measuring') : null);
    },
    shoot(request) {
      armed = request;
    },
    hidden() {
      if (armed === null) return;
      armed = null;
      io.log('Screenshot skipped: the page is hidden.');
    },
    stop() {
      stopped = true;
      armed = null;
      stopFrames?.();
    },
  };
}
