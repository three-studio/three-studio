import { DEVICE_LOG_FLUSH_MS } from '@three-studio/devices/core';
import type { LogBatch, LogQueue } from './logQueue';

/* The page's lines on their way to the editor: a batch at a time, while the server knows this page. */

export interface PostOptions {
  /** The request outlives the page: for what waits as the page goes. */
  keepalive?: boolean;
}

export interface LogBatches {
  /**
   * The server knows this device: lines may leave — before that, it would
   * ignore them — and what waits leaves at once, the page's first moments.
   */
  link: () => void;
  /** A stream lost, a reopen elsewhere or a link gone: every line waits. */
  unlink: () => void;
  isLinked: () => boolean;
  /**
   * A batch `DEVICE_LOG_FLUSH_MS` from now, unless one is due already: the
   * first line after a quiet moment waits that long, so that a burst leaves
   * as one batch, and the batches that follow keep that pace.
   */
  later: () => void;
  /** What waits, now, in a request that outlives the page. */
  last: () => void;
  /** No batch leaves by itself any more. Still linked, so that the page's last lines go as it unloads. */
  stop: () => void;
}

/** `post` resolves the answer's status, or `0` when none came: the request failed on the way. */
export function createLogBatches(logs: LogQueue, post: (batch: LogBatch, options?: PostOptions) => Promise<number>): LogBatches {
  let linked = false;
  let stopped = false;
  /** Batches posted and not answered yet. */
  let sending = 0;
  let flush: ReturnType<typeof setTimeout> | undefined;

  const hold = (): void => {
    clearTimeout(flush);
    flush = undefined;
  };

  /** Posts the next batch, and settles it by the answer. */
  const send = (options?: PostOptions): void => {
    const batch = logs.take();
    if (batch === null) return;
    sending += 1;
    void post(batch, options).then((status) => {
      sending -= 1;
      if (status === 0) {
        // Lost on the way: tried again at the same pace while the stream
        // holds. Unlinking would keep every line until the stream next
        // breaks, which one answering its pings never does; a network that is
        // really gone breaks the stream too, and its next hello comes first.
        logs.putBack(batch);
      } else if (status !== 204) {
        logs.lose(batch);
      }
      later();
    });
  };

  /** The next batch, while linked, with none in flight. */
  const next = (): void => {
    hold();
    if (linked && sending === 0) send();
  };

  const later = (): void => {
    if (!linked || stopped || flush !== undefined) return;
    flush = setTimeout(next, DEVICE_LOG_FLUSH_MS);
  };

  return {
    link() {
      linked = true;
      next();
    },
    unlink() {
      linked = false;
      hold();
    },
    isLinked: () => linked,
    later,
    last() {
      if (!linked) return;
      hold();
      // One batch, whether another is in flight or not: a browser lets the
      // requests that outlive a page carry 64 KB in all, and a batch may hold
      // 48. Lines leave every quarter of a second while linked, so what waits
      // here is the last moment's.
      send({ keepalive: true });
    },
    stop() {
      stopped = true;
      hold();
    },
  };
}
