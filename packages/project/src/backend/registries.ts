import { Registry, combineDisposables, createCoreRegistries, type ChannelId, type Disposable } from '@three-studio/core';
import { KERNEL_KIND_BACKENDS } from '../kinds';
import type { ProjectRegistries } from '../kinds/kindBackend';
import { scriptChannels } from '../scripts/channels';
import type { ServedChannel } from './channel';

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

export function activateBackend(registries: BackendRegistries): Disposable {
  return combineDisposables([
    ...scriptChannels.map((channel) => registries.channels.register(channel)),
    ...KERNEL_KIND_BACKENDS.map((part) => registries.assetKindBackends.register(part)),
  ]);
}
