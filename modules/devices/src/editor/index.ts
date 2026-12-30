import { combineDisposables, fixedId, type Disposable } from '@three-studio/core';
import type { EditorRegistries } from '@three-studio/editor';
import { DEVICE_COMMANDS } from './commands';
import { liveReload } from './liveReload';
import { devices } from './service';
import { category } from './settings';
import { DeviceButton } from './toolbar';

/* The devices, the editor part: a game launched on a phone from the window, and what the phones say back. */

/** Registers the devices' commands, their button, their settings' page, and what each window holds of them. Disposing takes them out again. */
export function activate(registries: EditorRegistries): Disposable {
  return combineDisposables([
    ...DEVICE_COMMANDS.map((command) => registries.commands.register(command)),
    registries.toolbar.register({ id: fixedId('toolbarItem', 'devices'), place: 'main.beside', order: 10, show: { component: DeviceButton } }),
    registries.settingsCategories.register(category),
    registries.windowServices.register(devices),
    registries.windowServices.register(liveReload),
  ]);
}
