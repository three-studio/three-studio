import {
  DEVICE_HEARTBEAT_MS,
  DEVICE_PROTOCOL_VERSION,
  type DeviceBackend,
  type DeviceHello,
  type DeviceLogMessage,
  type DeviceMessageType,
  type DeviceState,
  type DeviceStatsReport,
  type DeviceStatusReport,
  type DeviceTransport,
  type ServerMessage,
} from '@three-studio/devices/core';
import { createFrames, type FramesIo } from './frames';
import { createLogBatches, type PostOptions } from './logBatches';
import type { LogQueue } from './logQueue';
import type { PlayerRenderer } from './stats';
import { createStream, type DeviceNotice, type StreamIo } from './stream';

export type { DeviceNotice, ProbeAnswer, StreamHandlers } from './stream';

/*
 * The link a served page keeps with the editor, without the page around it.
 *
 * Everything the browser does — the stream, the posts, the reload, the words
 * on screen — comes in through `io`, and the timers are the globals', so that
 * a test can fake all of it and check what is left: when the page says
 * hello, when it restarts, and when it gives up. `index.ts` is the browser's
 * side.
 */

/** The page as it loaded. */
export interface DevicePage {
  device: string;
  /** The launch the page runs, from its script tag; `null` on the waiting page. */
  launch: string | null;
  /** The editor asked for this load: the game starts without its Play screen. */
  asked: boolean;
  /**
   * The page before this one, in this tab, was ended in the foreground and
   * loaded again by the browser — on a phone, most likely for the memory it
   * used.
   */
  reloaded: boolean;
  identity: Pick<DeviceHello, 'userAgent' | 'screen' | 'secureContext'>;
}

/** What the client hears of the runtime's `PlayerAnnouncement`: all of it but the game. */
export type HeardAnnouncement =
  | {
      readonly state: 'running';
      readonly backend: DeviceBackend;
      readonly renderer: PlayerRenderer;
      readonly start: () => void;
    }
  | { readonly state: 'failed'; readonly error: string };

export interface DeviceIo extends StreamIo, FramesIo {
  /** Resolves the answer's status, or `0` when none came: the request failed on the way. */
  post: (
    type: DeviceMessageType,
    message: DeviceHello | DeviceStatusReport | DeviceLogMessage | DeviceStatsReport,
    options?: PostOptions,
  ) => Promise<number>;
  /** Marks the next load as asked for by the editor, then reloads. */
  reload: () => void;
  /** Opens this same page — host, port and path — under the other scheme. */
  reopen: (transport: DeviceTransport) => void;
  show: (notice: DeviceNotice) => void;
  /** Whether the page is in front. */
  visible: () => boolean;
}

export interface DeviceClient {
  playerAnnounced: (detail: HeardAnnouncement) => void;
  /** The page is back — visible again, restored, online — and its stream may have died meanwhile. */
  wake: () => void;
  /** A line joined the queue: it leaves with the next batch, a moment from now. */
  logged: () => void;
  /**
   * The page is going, or hidden, which on a phone may be the last moment it
   * runs: what waits leaves now, in a request that outlives the page.
   */
  pageHidden: () => void;
}

export function startDeviceClient(page: DevicePage, io: DeviceIo, logs: LogQueue): DeviceClient {
  let state: DeviceState = page.launch === null ? 'waiting' : 'booting';
  let backend: DeviceBackend | null = null;
  let error: string | null = null;
  let shown: DeviceNotice | null = null;
  /** Restarting, or the link is gone: nothing more is sent or heard. */
  let done = false;
  /**
   * Said in each hello until one saying it is answered: a hello can be lost
   * or refused, and the server counts a reload once, for the device.
   */
  let reloaded = page.reloaded;

  const hello = (): DeviceHello => ({
    v: DEVICE_PROTOCOL_VERSION,
    device: page.device,
    launch: page.launch,
    ...page.identity,
    state,
    backend,
    error,
    reloaded,
  });

  const status = (): DeviceStatusReport => ({
    v: DEVICE_PROTOCOL_VERSION,
    device: page.device,
    state,
    backend,
    error,
  });

  /**
   * Says something new, and only something new. Once the editor said it
   * stopped, the errors that follow are that and not the network: they would
   * otherwise replace the one sentence that explains them.
   */
  const notice = (next: DeviceNotice, line: string): void => {
    if (next === shown || (next === 'unreachable' && shown === 'stopped')) return;
    shown = next;
    io.show(next);
    io.log(line);
  };

  const batches = createLogBatches(logs, (batch, options) =>
    io.post('log', { v: DEVICE_PROTOCOL_VERSION, device: page.device, launch: page.launch, ...batch }, options),
  );

  const frames = createFrames(io, (stats) => {
    // Not tried again when it fails: the next one is two seconds away.
    if (batches.isLinked()) {
      void io.post('stats', { v: DEVICE_PROTOCOL_VERSION, device: page.device, launch: page.launch, ...stats });
    }
  });

  const finish = (): void => {
    done = true;
    frames.stop();
    stream.end();
    batches.stop();
    clearInterval(beat);
  };

  /** Why this page has no frame to give, or `null` when it has one. */
  const noFrame = (): string | null => {
    if (page.launch === null) return 'the waiting page runs no game';
    if (state !== 'running') return 'the game is not running';
    // Its browser draws no frame for a page behind another, or a phone locked.
    if (!io.visible()) return 'the page is hidden';
    return null;
  };

  const receive = (message: ServerMessage | null): void => {
    switch (message?.type) {
      case 'launch':
        // Once: the page is going, and what it would hear meanwhile belongs
        // to the one that replaces it.
        io.log(`Restarting on launch ${message.launch}.`);
        finish();
        io.reload();
        return;
      case 'reopen':
        // The server is about to listen under the other scheme, and this
        // page's connections go with the one it leaves. Once, as for a launch.
        // The page that opens there is another device to it: these lines
        // stay with this one.
        io.log(`Reopening over ${message.transport.toUpperCase()}.`);
        batches.unlink();
        finish();
        io.reopen(message.transport);
        return;
      case 'stopped':
        batches.unlink();
        notice('stopped', 'Three Studio stopped serving.');
        return;
      case 'options':
        // The waiting page runs no game: it has nothing to measure, nor to draw.
        if (page.launch !== null) frames.show(message.stats);
        return;
      case 'screenshot': {
        const why = noFrame();
        if (why === null) frames.shoot(message.request);
        else io.log(`Screenshot skipped: ${why}.`);
        return;
      }
      default:
        // A ping, or something a newer server says: either way, the stream lives.
        return;
    }
  };

  const stream = createStream(io, {
    opened(current) {
      notice('connected', page.launch === null ? 'Connected to Three Studio. Waiting for a launch.' : 'Connected to Three Studio.');
      const said = hello();
      void io.post('hello', said).then((answer) => {
        if (answer !== 204) return;
        // Taken, whatever became of the stream since: the reload is counted.
        if (said.reloaded) reloaded = false;
        // Only for the stream it was posted on, and only while it is open:
        // an answer that arrives after the stream broke links nothing.
        if (current()) batches.link();
      });
    },
    message: receive,
    broken: batches.unlink,
    unreachable: (line) => notice('unreachable', line),
    gone() {
      notice('gone', 'This link no longer works: Three Studio made a new one.');
      finish();
    },
  });

  // Only while a stream is open: with none, there is nobody to hear it, and
  // the hello of the next one says the same.
  const beat = setInterval(() => {
    if (stream.isOpen()) void io.post('status', status());
  }, DEVICE_HEARTBEAT_MS);

  stream.connect();

  return {
    playerAnnounced(detail) {
      if (done) return;
      if (detail.state === 'running') {
        state = 'running';
        backend = detail.backend;
        error = null;
        frames.start(detail.renderer);
        if (page.asked) {
          io.log('Started without the Play screen.');
          detail.start();
        }
      } else {
        state = 'failed';
        error = detail.error;
      }
      if (stream.isOpen()) void io.post('status', status());
    },
    wake() {
      if (done) return;
      frames.restart();
      stream.wake();
    },
    logged: batches.later,
    pageHidden() {
      frames.hidden();
      batches.last();
    },
  };
}
