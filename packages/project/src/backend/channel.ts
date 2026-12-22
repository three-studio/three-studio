import type { ChannelId } from '@three-studio/core';
import { handleOf, type ContributedChannel, type HostHandle } from '@three-studio/host-api';
import type { BackendCall } from './host';

/** A contributed channel closed over its handler: one shape whatever it carries, so that one registry holds them all. */
export interface ServedChannel {
  readonly id: ChannelId;
  readonly handle: HostHandle<BackendCall>;
}

/** Answers a contributed channel: `handler` runs with its arguments decoded, or not at all. */
export function serveChannel<A extends readonly unknown[], R>(
  channel: ContributedChannel<A, R>,
  handler: (call: BackendCall, ...args: A) => R | Promise<R>,
): ServedChannel {
  return { id: channel.name, handle: handleOf(channel, handler) };
}
