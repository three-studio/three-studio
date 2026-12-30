import { combineDisposables, type CoreRegistries, type Disposable } from '@three-studio/core';
import { DEVICE_SETTINGS } from './settings';

/* The devices, the core part: what a device and the server say to each other, and the server's settings. */

/** Registers the device server's settings. Disposing takes them out again. */
export function activate(registries: CoreRegistries): Disposable {
  return combineDisposables(DEVICE_SETTINGS.map((setting) => registries.settings.register(setting)));
}

/* The device server's settings: this person's, never a project's. */
export {
  DEFAULT_DEVICE_PORT,
  DEVICES_CATEGORY,
  devicesAddress,
  devicesLaunchForceWebGL,
  devicesLaunchMaxPixelRatio,
  devicesLaunchStats,
  devicesLiveReload,
  devicesPort,
  devicesTransport,
  isDeviceAddress,
  isPort,
} from './settings';
/* What a device and the server say to each other. */
export {
  DEVICE_BODY_LIMIT,
  DEVICE_FORGET_MS,
  DEVICE_HEARTBEAT_MS,
  DEVICE_LIMIT,
  DEVICE_LOG_BYTES,
  DEVICE_LOG_FLUSH_MS,
  DEVICE_LOG_LINES,
  DEVICE_LOG_PENDING,
  DEVICE_LOG_RATE,
  DEVICE_LOG_TEXT,
  DEVICE_PING_MS,
  DEVICE_PROTOCOL_VERSION,
  DEVICE_RATE,
  DEVICE_RETRY_MS,
  DEVICE_SCREENSHOT_LIMIT,
  DEVICE_SCREENSHOT_RATE,
  DEVICE_SCREENSHOT_WAIT_MS,
  DEVICE_SILENCE_MS,
  DEVICE_STATS_MS,
  DEVICE_STATS_RATE,
  DEVICE_STATS_WARMUP_MS,
  DEVICE_STREAMS_PER_DEVICE,
  DEVICE_STREAM_TIMEOUT_MS,
  DEVICE_TRANSPORTS,
  conformHello,
  conformLogMessage,
  conformStatsReport,
  conformStatusReport,
  cutLogText,
  isDeviceId,
  isDeviceTransport,
  isRequestId,
  parseServerMessage,
} from './protocol';
export type {
  DeviceBackend,
  DeviceHello,
  DeviceLogLevel,
  DeviceLogLine,
  DeviceLogMessage,
  DeviceMessageType,
  DeviceState,
  DeviceStats,
  DeviceStatsReport,
  DeviceStatusReport,
  DeviceTransport,
  ServerMessage,
} from './protocol';
export { describeUserAgent, deviceLabel } from './userAgent';
export type { DescribedUserAgent } from './userAgent';
/* A device's numbers in words, as its row and its own overlay both write them. */
export { describeDeviceStats } from './stats';
export type { DescribedDeviceStats } from './stats';
