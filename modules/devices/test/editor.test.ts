import { noOverrides } from '@three-studio/core';
import { devicesPort } from '@three-studio/devices/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { currentContext } from '../../../packages/editor/src/commands/command';
import { draftOf } from '../../../packages/editor/src/settings/draft';
import { settingsPages } from '../../../packages/editor/src/settings/pages';
import { paletteEntries } from '../../../packages/editor/src/shell/palette';
import { RegistriesContext } from '../../../packages/editor/src/registriesContext';
import { ServicesContext } from '../../../packages/editor/src/servicesContext';
import { toolbarItems } from '../../../packages/editor/src/shell/toolbars';
import { seed, testServices } from '../../../packages/editor/test/services';
import { DEVICE_COMMANDS } from '../src/editor/commands';
import { DeviceButton } from '../src/editor/toolbar';
import { builtInRegistries } from './windowRegistries';

/* What the devices give an editor window: their commands, their button and their page of the settings. */

const registries = builtInRegistries();

/** What the button reads only once it is opened, by name, as it is loaded. */
const loaded = vi.hoisted((): string[] => []);
vi.mock('../src/editor/popover', (original) => (loaded.push('the popover'), original()));
vi.mock('../src/editor/view', (original) => (loaded.push('its view'), original()));
vi.mock('../src/editor/qrCode', (original) => (loaded.push('the QR code'), original()));

describe("the devices' commands", () => {
  it('are named under the module', () => {
    expect(DEVICE_COMMANDS.map(({ id }) => id)).toEqual(
      ['launch', 'stop', 'port', 'reclaimPort', 'copyLink', 'openPage', 'newLink', 'toggleLiveReload', 'toggleStats', 'capture', 'toggleForceWebGL'].map(
        (name) => `devices.${name}`,
      ),
    );
  });

  it('are listed by the palette when they can act: with no project, the toggles alone', () => {
    const services = testServices({ registries });
    seed(services.project.store, { summary: null, sceneId: null, scenes: [] });

    // Live reload and the launch options are settings of Three Studio's, known
    // before the server has said anything. A launch serves the open project, a
    // link exists while the server runs, and a frame is a running device's.
    const offered = paletteEntries(registries, currentContext(registries, services)).map(({ id }) => id);
    expect(offered.filter((id) => id.startsWith('devices.')).sort()).toEqual(
      ['devices.port', 'devices.newLink', 'devices.toggleForceWebGL', 'devices.toggleLiveReload', 'devices.toggleStats'].sort(),
    );
  });

  it('are left by Play as they were, and none waits for Stop', () => {
    const services = testServices({ registries });
    const can = () => DEVICE_COMMANDS.map((command) => command.can(currentContext(registries, services)));
    const stopped = can();
    services.play.play();

    expect(services.play.store.getState().playState).not.toBe('stopped');
    expect(can()).toEqual(stopped);
    for (const command of DEVICE_COMMANDS) expect(command.waitsForStop(currentContext(registries, services)), command.id).toBe(false);
  });
});

describe("the devices' button", () => {
  it('stands beside Play', () => {
    expect(toolbarItems(registries, 'main.beside').map(({ show }) => show)).toEqual([{ component: DeviceButton }]);
  });

  it('is drawn with its popover not loaded, which its first opening does', async () => {
    const services = testServices({ registries });
    const drawn = renderToStaticMarkup(
      createElement(
        RegistriesContext.Provider,
        { value: registries },
        createElement(ServicesContext.Provider, { value: services }, createElement(DeviceButton)),
      ),
    );

    expect([...drawn.matchAll(/aria-label="([^"]*)"/g)].map(([, label]) => label)).toEqual(['Launch on Devices', 'Devices']);
    expect(loaded).toEqual([]);

    await import('../src/editor/popover');
    expect(loaded.sort()).toEqual(['its view', 'the QR code', 'the popover']);
  });
});

describe("the devices' settings", () => {
  const pages = settingsPages(registries);

  it('have a page of Three Studio Settings, before the shortcuts', () => {
    expect(pages.map(({ label }) => label)).toEqual(['Project', 'Rendering', 'Editor', 'Devices', 'Shortcuts']);
    const rows = pages.find(({ label }) => label === 'Devices')?.rows ?? [];
    expect(rows.map((row) => (row.kind === 'section' ? `§ ${row.title}` : `${row.setting.id}${row.drawer ? ' (drawer)' : ''}`))).toEqual([
      '§ Connection',
      'devices.port',
      'devices.transport',
      'devices.address (drawer)',
      '§ Launch',
      'devices.liveReload',
      'devices.launch.forceWebGL',
      'devices.launch.maxPixelRatio',
      'devices.launch.stats',
    ]);
  });

  it('hold Save on a port no server can listen on', () => {
    const draft = draftOf({ project: noOverrides(), application: noOverrides() }).put(devicesPort, 70000);
    expect(draft.blocked).toBe('Port: must be a whole number from 1 to 65535');
  });
});
