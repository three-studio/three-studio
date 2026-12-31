import type { Server } from 'node:http';
import type { ServerCertificate } from './certificateFile';
import type { DeviceRequestHandler } from './routes';
import { createDeviceListener } from './transport';

/* A port opened, from the one asked for up, and closed with every connection on it. */

/** How many ports above the kept one a start tries, when that one is held. */
const SLIDE = 9;

export interface Answering {
  readonly handler: DeviceRequestHandler;
  /** What it answers HTTPS with; `null` under plain HTTP. */
  readonly certificate: ServerCertificate | null;
}

export interface ListenOptions extends Answering {
  /** The interface to listen on; every one when unset. */
  readonly host: string | undefined;
  readonly onRefused: (address: string, code: string) => void;
  readonly trace: (line: string) => void;
}

/** A server, and the port it listens on. */
export interface Listened {
  readonly server: Server;
  readonly port: number;
}

/** The first of the port asked for and the nine above it that is free. */
export async function listenFrom(port: number, options: ListenOptions): Promise<Listened> {
  const last = Math.min(port + SLIDE, 65535);
  for (let candidate = port; candidate <= last; candidate += 1) {
    const listened = await tryListen(candidate, options);
    if (listened !== null) return listened;
  }
  throw new Error(`Ports ${port} to ${last} are all in use.`);
}

/**
 * A server listening on that port, or `null` when something else holds it:
 * under HTTPS with a certificate, under plain HTTP without one.
 */
export async function tryListen(port: number, { handler, certificate, host, onRefused, trace }: ListenOptions): Promise<Listened | null> {
  const server =
    certificate === null
      ? createDeviceListener('http', handler)
      : createDeviceListener('https', handler, { credentials: certificate, onRefused });
  try {
    await listenOn(server, port, host);
  } catch (cause) {
    if (cause instanceof Error && 'code' in cause && cause.code === 'EADDRINUSE') return null;
    throw cause;
  }
  // Once listening, an error is a broken socket rather than a refusal, and
  // an `error` event nobody listens to would take the main process down.
  server.on('error', (error) => trace(`server error: ${error.message}`));
  return { server, port };
}

function listenOn(server: Server, port: number, host: string | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const failed = (error: Error): void => {
      server.off('listening', listening);
      reject(error);
    };
    const listening = (): void => {
      server.off('error', failed);
      resolve();
    };
    server.once('error', failed);
    server.once('listening', listening);
    server.listen({ port, host });
  });
}

/** Closes a server and every connection to it, a phone's kept-alive one included. */
export function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}
