import { Registry, combineDisposables, createCoreRegistries, type ChannelId, type Disposable } from '@three-studio/core';
import { SCRIPT_CHANNELS } from '@three-studio/host-api';
import { KERNEL_KIND_BACKENDS } from '../kinds';
import type { ProjectRegistries } from '../kinds/kindBackend';
import { serveChannel, type ServedChannel } from './channel';

/**
 * What a project's side of the app knows by registration: what a project is
 * opened with — the core's, and the asset kinds' parts here —, and the channels
 * its windows may call beyond the kernel's own table.
 *
 * Made by a composition root, filled by activating. A channel no activated part
 * registers is one the main process does not answer.
 */
export interface BackendRegistries extends ProjectRegistries {
  readonly channels: Registry<ChannelId, ServedChannel>;
}

/** The backend's registries, empty. A root fills them by activating. */
export function createBackendRegistries(): BackendRegistries {
  return { ...createCoreRegistries(), assetKindBackends: new Registry('asset kind backend'), channels: new Registry('channel') };
}

/** The kernel's own: the scripts' channels, each the open project's to answer. */
const CHANNELS: readonly ServedChannel[] = [
  serveChannel(SCRIPT_CHANNELS.build, ({ host }) => host.project().buildScripts()),
  serveChannel(SCRIPT_CHANNELS.create, ({ host }, name, folder) => host.project().createScript(name, folder)),
  // Text, checked by its channel, and written to one file of the open project:
  // what the window generated, or whatever a script made up.
  serveChannel(SCRIPT_CHANNELS.writeTypings, ({ host }, text) => host.project().writeScriptTypings(text)),
];

export function activateBackend(registries: BackendRegistries): Disposable {
  return combineDisposables([
    ...CHANNELS.map((channel) => registries.channels.register(channel)),
    ...KERNEL_KIND_BACKENDS.map((part) => registries.assetKindBackends.register(part)),
  ]);
}
