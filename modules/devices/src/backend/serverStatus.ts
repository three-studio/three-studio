import type { SettingsValues } from '@three-studio/core';
import { devicesAddress, devicesPort, devicesTransport } from '@three-studio/devices/core';
import type { DeviceInfo, DeviceServerState, DeviceServerStatus, PortHolder } from '@three-studio/devices/host-api';
import { deviceUrls, selectedUrl, type ListedAddress } from './addresses';
import type { ServerCertificate } from './certificateFile';
import type { Launch } from './launch';

/* What the editor is told of the device server. */

/** The address a link is made of, `null` when the server picks it. */
export function chosenAddress(settings: SettingsValues): string | null {
  const address = settings.get(devicesAddress);
  return address === '' ? null : address;
}

/** What a status is made of, read at the moment it changed. */
export interface ServerView {
  readonly state: DeviceServerState;
  readonly error: string | undefined;
  readonly listening: {
    readonly port: number;
    readonly settings: SettingsValues;
    readonly token: string;
    readonly certificate: ServerCertificate | null;
  } | null;
  readonly holder: PortHolder | null;
  readonly launch: Launch | null;
  readonly reached: boolean;
  readonly devices: DeviceInfo[];
  readonly refusedBy: string[];
}

/** A server's status: under the settings it serves with while it runs, Three Studio's otherwise. */
export function serverStatus(view: ServerView, settings: SettingsValues, addresses: readonly ListedAddress[]): DeviceServerStatus {
  const { listening, launch } = view;
  const transport = settings.get(devicesTransport);
  const requestedPort = settings.get(devicesPort);
  const address = chosenAddress(settings);
  const urls = listening === null ? [] : deviceUrls(addresses, transport, listening.port, listening.token);
  const certificate = listening?.certificate ?? null;
  return {
    state: view.state,
    ...(view.error === undefined ? {} : { error: view.error }),
    transport,
    port: listening?.port ?? requestedPort,
    requestedPort,
    portHolder: view.holder,
    urls,
    selectedUrl: listening === null ? null : selectedUrl(urls, address),
    launch: launch === null ? null : { id: launch.id, at: launch.at, sceneName: launch.sceneName },
    reachedFromNetwork: view.reached,
    address,
    devices: view.devices,
    certificate:
      certificate === null
        ? null
        : { fingerprint: certificate.fingerprint, renewed: certificate.renewed, refusedBy: view.refusedBy },
  };
}
