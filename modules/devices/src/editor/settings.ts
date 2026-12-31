import { DEVICES_CATEGORY, devicesAddress } from '@three-studio/devices/core';
import { settingDrawer, type SettingsCategory } from '@three-studio/editor';
import { AddressDrawer } from './drawer';

/** The device server's page of Three Studio Settings, between the editor's and the shortcuts. */
export const category: SettingsCategory = {
  id: DEVICES_CATEGORY,
  label: 'Devices',
  scope: 'application',
  order: 20,
  drawers: [settingDrawer(devicesAddress, AddressDrawer)],
};
