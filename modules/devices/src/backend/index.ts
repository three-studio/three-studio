import { combineDisposables, type Disposable } from '@three-studio/core';
import type { BackendRegistries } from '@three-studio/project';
import { deviceChannels } from './channels';

/* The devices, the backend part: the server a phone on the same network plays the open project from. */

/** Registers what the windows ask of the device server. Disposing takes it out again. */
export function activate(registries: BackendRegistries): Disposable {
  return combineDisposables(deviceChannels.map((channel) => registries.channels.register(channel)));
}
