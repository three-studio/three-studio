import type { Feature } from '../feature';

/** The phones a game is tried on: a server in the main process and a popover, nothing in a scene. */
export const devices: Feature = {
  id: 'devices',
  registers: [],
  sources: [
    'node_modules/qr',
    'packages/core/src/devices',
    'packages/editor/src/commands/deviceCommands.ts',
    'packages/editor/src/services/devices.ts',
    'packages/editor/src/settings/drawers/AddressDrawer.tsx',
    'packages/editor/src/shell/DeviceButton.tsx',
    'packages/editor/src/shell/DevicePopover.tsx',
    'packages/editor/src/shell/deviceView.ts',
    'packages/editor/src/shell/liveReload.ts',
    'packages/host-api/src/devices.ts',
    'packages/ui/src/QrCode.tsx',
    'packages/ui/src/qrMatrix.ts',
  ],
  needs: [],
};
