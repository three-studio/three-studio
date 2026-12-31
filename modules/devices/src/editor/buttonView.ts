import type { SettingsValues } from '@three-studio/core';
import { devicesLiveReload } from '@three-studio/devices/core';
import type { DeviceServerStatus } from '@three-studio/devices/host-api';
import { deviceLink, hasSlid, holderName, localDeviceUrl } from './service';

/*
 * What the devices' button says, read from the status alone: apart from what
 * its popover does, which is read the first time it opens.
 */

/** The dot on the button's icon: nothing while stopped. */
export type DeviceDot = 'none' | 'starting' | 'running' | 'slid' | 'error';

export interface ButtonView {
  dot: DeviceDot;
  /** The button's tooltip: what it does, then where devices are served or what is wrong. */
  title: string;
  /** The devices connected: the number the button shows. */
  count: number;
  /** Why the server is not on the port it asked for, after a slide. */
  note: string | null;
}

export function buttonView(status: DeviceServerStatus | null, application: SettingsValues): ButtonView {
  // A stopped server has forgotten every device, whatever a status says.
  const listed = status?.state === 'running' ? status.devices : [];
  const count = listed.filter((device) => device.connected).length;
  const note = hasSlid(status) ? slidNote(status) : null;
  const served = deviceLink(status) ?? localDeviceUrl(status);
  return { dot: dotOf(status), title: titleOf(status, { served, note, count, liveReload: application.get(devicesLiveReload) }), count, note };
}

const LAUNCH = 'Launch on Devices';

function dotOf(status: DeviceServerStatus | null): DeviceDot {
  if (status === null || status.state === 'stopped') return 'none';
  if (status.state === 'running') return hasSlid(status) ? 'slid' : 'running';
  return status.state;
}

/** After a slide, what holds the port asked for. */
function slidNote(status: DeviceServerStatus): string {
  const holder = status.portHolder;
  return holder === null
    ? `${status.requestedPort} is in use by another program.`
    : `${status.requestedPort} is held by ${holderName(holder)}.`;
}

/** The first line of the button's tooltip: what it does, and to how many devices. */
function launchLine(count: number): string {
  if (count === 0) return LAUNCH;
  return `${LAUNCH} — ${count} ${count === 1 ? 'device' : 'devices'}`;
}

/**
 * What the button does, its first line naming live reload while it is on: a
 * click then launches, and every change after it relaunches.
 */
function titleOf(
  status: DeviceServerStatus | null,
  { served, note, count, liveReload }: { served: string | null; note: string | null; count: number; liveReload: boolean },
): string {
  const live = liveReload ? ' — live reload' : '';
  switch (status?.state) {
    case 'starting':
      return `${LAUNCH}${live}\nThe device server is starting…`;
    case 'error':
      return status.error === undefined
        ? `${LAUNCH}${live}\nThe device server could not start.`
        : `${LAUNCH}${live}\nThe device server could not start: ${status.error}`;
    case 'running':
      return [
        `${launchLine(count)}${live}`,
        served,
        note === null ? null : `Served on port ${status.port}: ${note}`,
      ]
        .filter((line) => line !== null)
        .join('\n');
    default:
      return `${LAUNCH}${live}`;
  }
}
