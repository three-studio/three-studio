import { contributedName, type HostHandle } from '@three-studio/host-api';
import type { BackendHost, BackendRegistries } from '@three-studio/project';
import type { CallEvent } from './ipc';

/**
 * Registers every contributed channel, each under its prefixed name, through
 * what the kernel's go through: a window reaches one by its id, behind the
 * prefix its preload adds, and an id nobody registered has no handler at all.
 */
export function serveContributed(
  registries: BackendRegistries,
  host: BackendHost,
  register: (name: string, handle: HostHandle<CallEvent>) => void,
): void {
  for (const { id, handle } of registries.channels.values()) {
    register(contributedName(id), (_event, values) => handle({ host }, values));
  }
}
