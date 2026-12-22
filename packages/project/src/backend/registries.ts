import { Registry, combineDisposables, createCoreRegistries, type ChannelId, type CoreRegistries, type Disposable } from '@three-studio/core';
import { SCRIPT_CHANNELS } from '@three-studio/host-api';
import { serveChannel, type ServedChannel } from './channel';

/**
 * What a project's side of the app knows by registration: the core's, and the
 * channels its windows may call beyond the kernel's own table.
 *
 * Made by a composition root, filled by activating. A channel no activated part
 * registers is one the main process does not answer.
 */
export interface BackendRegistries extends CoreRegistries {
  readonly channels: Registry<ChannelId, ServedChannel>;
}

/** The backend's registries, empty. A root fills them by activating. */
export function createBackendRegistries(): BackendRegistries {
  return { ...createCoreRegistries(), channels: new Registry('channel') };
}

/** The kernel's own: the scripts' channels, each the open project's to answer. */
const CHANNELS: readonly ServedChannel[] = [
  serveChannel(SCRIPT_CHANNELS.build, ({ host }) => host.project().buildScripts()),
  serveChannel(SCRIPT_CHANNELS.create, ({ host }, name) => host.project().createScript(name)),
  // Text, checked by its channel, and written to one file of the open project:
  // what the window generated, or whatever a script made up.
  serveChannel(SCRIPT_CHANNELS.writeTypings, ({ host }, text) => host.project().writeScriptTypings(text)),
];

export function activateBackend(registries: BackendRegistries): Disposable {
  return combineDisposables(CHANNELS.map((channel) => registries.channels.register(channel)));
}
