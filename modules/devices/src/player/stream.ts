import { DEVICE_PING_MS, DEVICE_STREAM_TIMEOUT_MS, parseServerMessage, type ServerMessage } from '@three-studio/devices/core';

/*
 * The stream a page hears the editor on: opened, proven alive by whatever
 * comes down it, and opened again when it falls silent, breaks or is refused.
 */

/** What the page tells the person, when it can: the waiting page says each one, the game only `gone`. */
export type DeviceNotice = 'connected' | 'stopped' | 'unreachable' | 'gone';

/** What `HEAD ./` says about the link: the page is served, the token is gone, or nothing answered. */
export type ProbeAnswer = 'here' | 'gone' | 'unreachable';

export interface StreamHandlers {
  onOpen: () => void;
  onMessage: (data: string) => void;
  /**
   * `closed` when the browser gave up on the stream for good — the server
   * answered it with an error — rather than lost it and retrying on its own.
   */
  onError: (closed: boolean) => void;
}

export interface StreamIo {
  openStream: (handlers: StreamHandlers) => { close: () => void };
  probe: () => Promise<ProbeAnswer>;
  log: (line: string) => void;
}

export interface StreamListener {
  /** `current` is whether that same stream is still open: what is posted on it may be answered after it broke. */
  opened: (current: () => boolean) => void;
  /** `null` for what this page does not know, which a newer server may say. */
  message: (message: ServerMessage | null) => void;
  /** The stream broke, or is about to be opened anew: the server knows this page no more. */
  broken: () => void;
  unreachable: (line: string) => void;
  /** The token is gone, and the link with it. */
  gone: () => void;
}

export interface Stream {
  connect: () => void;
  isOpen: () => boolean;
  /** Opens it anew, unless something came down it lately. */
  wake: () => void;
  /** Closes it for good. */
  end: () => void;
}

/** The first wait before asking again for a stream the server refused; doubled on each refusal. */
const FIRST_RETRY_MS = 3_000;
const LAST_RETRY_MS = 30_000;

/**
 * How long without a word before waking reopens the stream: longer than the
 * server's pings are apart, so that a stream that heard one lately is kept.
 */
const WAKE_SILENCE_MS = DEVICE_PING_MS + 5_000;

export function createStream(io: StreamIo, listener: StreamListener): Stream {
  let stream: { close: () => void } | null = null;
  /** Counts streams, so that a late event from one already closed, or ended, is told apart. */
  let generation = 0;
  let open = false;
  let lastHeard = Date.now();
  let silence: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let retryDelay = FIRST_RETRY_MS;

  /** Whatever came in proves the stream alive, and puts off reopening it. */
  const heard = (): void => {
    lastHeard = Date.now();
    clearTimeout(silence);
    silence = setTimeout(() => {
      io.log('No word from Three Studio for a while. Reconnecting.');
      connect();
    }, DEVICE_STREAM_TIMEOUT_MS);
  };

  const close = (): void => {
    generation += 1;
    open = false;
    stream?.close();
    stream = null;
    clearTimeout(silence);
    clearTimeout(retry);
  };

  /**
   * After a stream the server refused: the token may be gone, and nothing
   * else would say so — `EventSource` reports an error without its status.
   */
  const refused = (): void => {
    close();
    const mine = generation;
    void io.probe().then((answer) => {
      // Woken meanwhile, and already on another stream, or ended.
      if (mine !== generation) return;
      if (answer === 'gone') {
        listener.gone();
        return;
      }
      if (answer === 'unreachable') listener.unreachable('Three Studio cannot be reached. Trying again.');
      retry = setTimeout(connect, retryDelay);
      retryDelay = Math.min(retryDelay * 2, LAST_RETRY_MS);
    });
  };

  function connect(): void {
    listener.broken();
    close();
    const mine = generation;
    heard();
    stream = io.openStream({
      onOpen: () => {
        if (mine !== generation) return;
        open = true;
        retryDelay = FIRST_RETRY_MS;
        heard();
        listener.opened(() => mine === generation && open);
      },
      onMessage: (data) => {
        if (mine !== generation) return;
        heard();
        listener.message(parseServerMessage(data));
      },
      onError: (closed) => {
        if (mine !== generation) return;
        open = false;
        listener.broken();
        // Lost rather than refused, the browser retries on its own, every
        // `retry` the server set.
        if (closed) refused();
        else listener.unreachable('Lost Three Studio. Trying again.');
      },
    });
  }

  return {
    connect,
    isOpen: () => open,
    wake() {
      if (Date.now() - lastHeard < WAKE_SILENCE_MS) return;
      io.log('Back after a while. Reconnecting.');
      connect();
    },
    end: close,
  };
}
