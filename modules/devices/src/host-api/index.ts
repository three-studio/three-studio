/* The devices, the host-api part: what an editor window and the device server say to each other. */

export { DEVICE_CHANNELS, DEVICE_EVENTS } from './channels';
/* What a device launch runs: the editor's in-memory state, as Play would run it. */
export { decodeLaunchSnapshotJson, encodeLaunchSnapshot, receiveLaunch } from './launchSnapshot';
export type { LaunchSnapshot, LaunchSnapshotJson, ReceivedLaunch } from './launchSnapshot';
/* What the device server tells a window. */
export { decodeDeviceLogs, decodeDeviceScreenshot, decodeDeviceServerStatus } from './status';
export type {
  DeviceCertificateStatus,
  DeviceInfo,
  DeviceLogs,
  DeviceScreenshot,
  DeviceServerState,
  DeviceServerStatus,
  DeviceUrl,
  PortHolder,
} from './status';
