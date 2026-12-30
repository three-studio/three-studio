import { fixedId } from '@three-studio/core';
import { DEVICE_CHANNELS, DEVICE_EVENTS, type DeviceServerStatus } from '@three-studio/devices/host-api';
import { describe, expect, it } from 'vitest';
import { faults, testChannels } from '../../../packages/host-api/test/everyChannel';
import type { Visit } from '../../../packages/host-api/test/samples';

const status: DeviceServerStatus = {
  state: 'stopped',
  transport: 'http',
  port: 7700,
  requestedPort: 7700,
  portHolder: null,
  urls: [],
  selectedUrl: null,
  launch: null,
  reachedFromNetwork: false,
  address: null,
  devices: [],
  certificate: null,
};

function eachCall(visit: Visit): void {
  visit(DEVICE_CHANNELS.status, { args: [], reply: status });
  visit(DEVICE_CHANNELS.start, { args: [], reply: { ...status, state: 'running' } });
  visit(DEVICE_CHANNELS.stop, { args: [], reply: status });
  visit(DEVICE_CHANNELS.launch, {
    args: [
      {
        entry: { id: fixedId('scene', 'main'), name: 'Main', sceneJson: '{}' },
        libraries: { 'sample.tuning': { [fixedId('asset', 'brick')]: '{}' } },
        settings: { 'rendering.shadows': false },
      },
    ],
    reply: null,
  });
  visit(DEVICE_CHANNELS.reclaimPort, { args: [], reply: status });
  visit(DEVICE_CHANNELS.regenerateToken, { args: [], reply: status });
  visit(DEVICE_CHANNELS.restart, { args: ['abc12345'], reply: status });
  visit(DEVICE_CHANNELS.screenshot, { args: ['abc12345'], reply: { path: '/shots/a.png', width: 1, height: 1, bytes: 1 } });
  visit(DEVICE_CHANNELS.revealScreenshot, { args: ['/shots/a.png'], reply: undefined });
}

describe("each of the devices' channels", () => {
  it('has a call here', () => {
    const called: string[] = [];
    eachCall((channel) => called.push(channel.name));
    expect(called.sort()).toEqual(Object.values(DEVICE_CHANNELS).map(({ name }) => name).sort());
  });

  testChannels(eachCall);

  it('refuses a status with a field missing, and an id no device could have, at its place', () => {
    const { devices: _devices, ...rest } = status;
    expect(faults(DEVICE_CHANNELS.status.reply(rest, []))).toEqual(['devices: is missing']);
    expect(faults(DEVICE_CHANNELS.restart.args(['../x']))).toEqual(['[0]: expected a device id, found "../x"']);
  });
});

describe("the devices' events", () => {
  it('decode what the server sends, and refuse what it should not', () => {
    expect(DEVICE_EVENTS.changed.decode(structuredClone(status), []).ok).toBe(true);
    expect(faults(DEVICE_EVENTS.log.decode({}, [])).length).toBe(5);
  });
});
