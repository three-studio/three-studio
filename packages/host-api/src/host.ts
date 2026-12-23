import { formatDiagnostics } from '@three-studio/core';
import type { Calls, HostCalls } from './bridge';
import { CHANNELS, type BridgeHandlers, type Channel, type ChannelsOf, type HandlersOf, type HostEvent } from './channels';

/** What the host registers for a channel: the arguments as they arrived, answered by the handler. */
export type HostHandle<E> = (event: E, args: readonly unknown[]) => Promise<unknown>;

type Register<E> = (name: string, handle: HostHandle<E>) => void;

/** The keys a table holds, each checked as one of its own. */
function keysOf<T extends object>(record: T): (keyof T)[] {
  return Object.keys(record).filter((key): key is Extract<keyof T, string> => Object.hasOwn(record, key));
}

/**
 * Registers every channel once, each with its handler: its arguments decoded
 * before the handler runs. Arguments a channel refuses never reach the handler;
 * the call rejects with the channel's name and each fault at its index, which
 * the window's caller shows as it shows any error the host raised.
 *
 * Walked as the correlated record it is: a group, then a member, each by a
 * generic key, so that a channel and its handler are read through one key and
 * pair without an assertion.
 */
export function serveChannels<E>(handlers: BridgeHandlers<E>, register: Register<E>): void {
  for (const group of keysOf(CHANNELS)) serveGroup(group, handlers, register);
}

function serveGroup<G extends keyof HostCalls, E>(group: G, handlers: BridgeHandlers<E>, register: Register<E>): void {
  const channels: ChannelsOf<HostCalls[G]> = CHANNELS[group];
  const own: HandlersOf<HostCalls[G], E> = handlers[group];
  for (const member of keysOf(channels)) serveMember(channels, own, member, register);
}

function serveMember<C extends Calls, K extends keyof C, E>(
  channels: ChannelsOf<C>,
  handlers: HandlersOf<C, E>,
  member: K,
  register: Register<E>,
): void {
  register(channels[member].name, handleOf(channels[member], handlers[member]));
}

/** A channel closed over its handler: what runs for each call, its arguments decoded first. The kernel's and the contributed ones alike. */
export function handleOf<A extends readonly unknown[], R, E>(
  channel: Channel<A, R>,
  handler: (event: E, ...args: A) => R | Promise<R>,
): HostHandle<E> {
  return async (event, values) => {
    const args = channel.args(values);
    if (!args.ok) throw new Error(formatDiagnostics(`${channel.name}: arguments refused`, args.diagnostics));
    return handler(event, ...args.value);
  };
}

/** Whatever the host sends a window through: a `WebContents`. */
export interface EventTarget {
  send(name: string, value: unknown): void;
}

/** Sends a window one of the events, typed by it: what the host says is what the window's decoder reads. */
export function sendEvent<T>(target: EventTarget, event: HostEvent<T>, value: T): void {
  target.send(event.name, value);
}

/**
 * A listener for a message a window sends without asking, its value decoded
 * first. A value refused is ignored and logged: the window's one message is a
 * flag, and a defect or a script sending anything else changes nothing.
 */
export function hearEvent<T, S>(event: HostEvent<T>, listener: (sender: S, value: T) => void): (sender: S, value: unknown) => void {
  return (sender, value) => {
    const decoded = event.decode(value, []);
    if (decoded.ok) listener(sender, decoded.value);
    else console.warn(formatDiagnostics(`${event.name}: refused`, decoded.diagnostics));
  };
}
