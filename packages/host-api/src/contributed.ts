import { formatDiagnostics, type ChannelId } from '@three-studio/core';
import type { StudioBridge } from './bridge';
import type { Channel, HostEvent } from './channels';

/*
 * What a feature's window and its backend say to each other, contributed.
 *
 * The kernel's calls are a table the preload knows by heart (`CHANNELS`). A
 * module's cannot be in it: the preload is built with the app, and naming a
 * module there would be an edit of the kernel for each one. So a contributed
 * call crosses the preload undecoded and is decoded where its definition is —
 * its arguments in the main process, before the handler; its reply in the
 * window, before the caller.
 *
 * A definition is a plain value, written once in its owner's `host-api` part
 * and imported by both ends: its types come from its decoders, and there is no
 * second one to keep in step.
 */

/** A call a feature adds: its id, prefixed by its owner, its arguments' decoder and its reply's. */
export interface ContributedChannel<A extends readonly unknown[], R> extends Channel<A, R> {
  readonly name: ChannelId;
}

/** A message a feature's backend sends its windows. Its id is told apart from a channel's by nothing: name it for what happened. */
export interface ContributedEvent<T> extends HostEvent<T> {
  readonly name: ChannelId;
}

/**
 * The name a contributed channel or event crosses under.
 *
 * The preload adds the prefix itself, to whatever the page names, and no
 * channel of the kernel starts with it: a script that calls the undecoded door
 * with `project:open` asks for `contributed:project:open`, which nobody serves.
 */
export function contributedName(id: string): string {
  return `contributed:${id}`;
}

/** The one part of the bridge these need: any window's host, or a test's. */
type ContributedHost = Pick<StudioBridge, 'contributed'>;

/** Calls a contributed channel; its reply is decoded here, and one refused rejects the call with every fault. */
export async function callHost<A extends readonly unknown[], R>(
  host: ContributedHost,
  channel: ContributedChannel<A, R>,
  ...args: A
): Promise<R> {
  return replyOf(channel, await host.contributed.invoke(channel.name, args));
}

/** Listens to a contributed event, decoded here; answers how to stop. */
export function listenHost<T>(host: ContributedHost, event: ContributedEvent<T>, listener: (value: T) => void): () => void {
  return host.contributed.on(event.name, hearing(event, listener));
}

/** A channel's reply, decoded, or the refusal its caller shows as it shows any error the host raised. */
export function replyOf<A extends readonly unknown[], R>(channel: Channel<A, R>, value: unknown): R {
  const reply = channel.reply(value, []);
  if (reply.ok) return reply.value;
  throw new Error(formatDiagnostics(`${channel.name}: reply refused`, reply.diagnostics));
}

/** What hands an event's values to its listener, decoded. One refused never reaches it, and is logged where a defect is looked for. */
export function hearing<T>(event: HostEvent<T>, listener: (value: T) => void): (value: unknown) => void {
  return (value) => {
    const decoded = event.decode(value, []);
    if (decoded.ok) listener(decoded.value);
    else console.error(formatDiagnostics(`${event.name}: event refused`, decoded.diagnostics));
  };
}
