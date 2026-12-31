import type { DeviceServerStatus } from '@three-studio/devices/host-api';

/** One entry of the address picker. `''` is the automatic choice. */
export interface AddressOption {
  value: string;
  label: string;
}

const AUTOMATIC: AddressOption = { value: '', label: 'Automatic' };

/**
 * The picker's options: automatic, then every address a phone can use, with
 * what it is on. Never `localhost`, which only this computer can open. A
 * chosen address the server does not list is offered too, as not connected,
 * so the picker still shows what the settings keep. Shared by the popover,
 * whose choice is the server's, and the Devices page, whose is its draft's.
 */
export function addressOptions(status: DeviceServerStatus | null, chosen: string | null): AddressOption[] {
  const running = status?.state === 'running';
  const network = running ? (status?.urls ?? []).filter((url) => url.address !== 'localhost') : [];
  const options = [
    AUTOMATIC,
    ...network.map((url) => ({ value: url.address, label: `${url.address} — ${url.label}` })),
  ];
  if (chosen !== null && !network.some((url) => url.address === chosen)) {
    options.push({ value: chosen, label: running ? `${chosen} — not connected` : chosen });
  }
  return options;
}
