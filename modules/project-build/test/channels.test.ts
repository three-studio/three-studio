import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROJECT_FILE_NAME, assertDefined } from '@three-studio/core';
import { callHost, createStudioBridge, listenHost, type HostHandle, type StudioBridge } from '@three-studio/host-api';
import { buildActiveProfile, buildProfiles, type BuildProfile } from '@three-studio/project-build/core';
import { BUILD_CHANNELS, BUILD_EVENTS, decodeBuildResult, type BuildProgress } from '@three-studio/project-build/host-api';
import { describe, expect, it, vi } from 'vitest';
import { createAppData } from '../../../apps/desktop/src/main/appData';
import { createAppSettings } from '../../../apps/desktop/src/main/appSettings';
import { createBackendHost, serveContributed } from '../../../apps/desktop/src/main/backend';
import type { CallEvent } from '../../../apps/desktop/src/main/ipc';
import { createSession } from '../../../apps/desktop/src/main/session';
import type { Windows } from '../../../apps/desktop/src/main/windows';
import { playerTemplates } from '../../../apps/desktop/test/templates';
import { builtInRegistries } from './registries';

/*
 * The build's channels, from a window's call to the folder written: the real
 * client, the main's registries and a real project, with Electron's part —
 * carry a call, carry an event, show a dialog — written out here.
 */

const registries = builtInRegistries();
const WEB = assertDefined(buildProfiles.default[0], 'the profile a project starts with');
const ITCH: BuildProfile = { ...WEB, id: 'itch', name: 'Itch' };

/** The main's side for one test, a project open in it, and the windows opened on it. */
async function desk() {
  const userData = await mkdtemp(join(tmpdir(), 'studio-build-data-'));
  const appData = createAppData(userData, () => undefined);
  const session = createSession({ registries, onAssetsChanged: () => undefined });
  const project = await session.create('Races', await mkdtemp(join(tmpdir(), 'studio-build-')));
  const shown: string[] = [];
  const { host } = createBackendHost({
    registries,
    playerRoots: [await playerTemplates()],
    project: () => session.requireProject(),
    appData,
    settings: createAppSettings(appData, registries, () => undefined),
    send: () => {
      throw new Error('a build is told to the window that asked, never to every one');
    },
    showInFileManager: (path) => void shown.push(path),
    trace: () => undefined,
  });
  const pickFolder = vi.fn<Windows['pickFolder']>(() => Promise.resolve(null));
  const served = new Map<string, HostHandle<CallEvent>>();
  serveContributed(
    registries,
    host,
    { ask: () => Promise.resolve(0), pickSavePath: () => Promise.resolve(null), pickFolder },
    (name, handle) => served.set(name, handle),
  );

  let windows = 0;
  /** A window on the project, the steps it heard, and what closes it: sending to one that is closed throws, as Electron's does. */
  const openWindow = () => {
    const id = (windows += 1);
    let closed = false;
    const listeners = new Map<string, (value: unknown) => void>();
    const sender = {
      id,
      isDestroyed: () => closed,
      send: (name: string, value: unknown) => {
        if (closed) throw new Error('Object has been destroyed');
        listeners.get(name)?.(structuredClone(value));
      },
    };
    const bridge: StudioBridge = createStudioBridge(
      {
        invoke: (name, args) => assertDefined(served.get(name), `a handler on ${name}`)({ sender }, args),
        send: () => undefined,
        on: (name, listener) => {
          listeners.set(name, listener);
          return () => listeners.delete(name);
        },
        pathForFile: () => '',
      },
      {
        platform: 'darwin',
        windowRole: 'editor',
        projectPath: project.path,
        sceneId: null,
        versions: { electron: 'test', chrome: 'test', node: 'test' },
        smoke: false,
      },
    );
    const heard: BuildProgress[] = [];
    listenHost(bridge, BUILD_EVENTS.progress, (progress) => heard.push(progress));
    return { bridge, heard, close: () => void (closed = true) };
  };
  return { project, userData, pickFolder, shown, openWindow };
}

describe('a build', () => {
  it('goes into the folder this computer keeps, its progress told to the window that asked alone', async () => {
    const { userData, pickFolder, openWindow } = await desk();
    const asking = openWindow();
    const other = openWindow();
    const folder = join(userData, 'web');
    pickFolder.mockResolvedValue(folder);
    await callHost(asking.bridge, BUILD_CHANNELS.chooseFolder, 'web');

    expect(await callHost(asking.bridge, BUILD_CHANNELS.run)).toMatchObject({ outputDir: folder, profile: { id: 'web', name: 'Web' } });
    expect(await readdir(folder)).toContain('index.html');
    expect(asking.heard.at(-1)).toEqual({ fraction: 1, step: 'Done' });
    expect(other.heard).toEqual([]);
  });

  it('is finished for a window closed meanwhile, which is told nothing', async () => {
    const { userData, pickFolder, openWindow } = await desk();
    const { bridge, heard, close } = openWindow();
    const folder = join(userData, 'web');
    pickFolder.mockResolvedValue(folder);
    await callHost(bridge, BUILD_CHANNELS.chooseFolder, 'web');

    close();
    await callHost(bridge, BUILD_CHANNELS.run);
    expect(await readdir(folder)).toContain('index.html');
    expect(heard).toEqual([]);
  });

  it('runs the profile the file calls active, and says which has no folder', async () => {
    const { project, userData, pickFolder, openWindow } = await desk();
    const { bridge } = openWindow();
    await expect(callHost(bridge, BUILD_CHANNELS.run)).rejects.toThrow('"Web" has no output folder. Choose one in File ▸ Build….');

    pickFolder.mockResolvedValue(join(userData, 'web'));
    await callHost(bridge, BUILD_CHANNELS.chooseFolder, 'web');
    await project.setSettings({ [buildProfiles.id]: [WEB, ITCH], [buildActiveProfile.id]: 'itch' });
    await expect(callHost(bridge, BUILD_CHANNELS.run)).rejects.toThrow('"Itch" has no output folder. Choose one in File ▸ Build….');

    pickFolder.mockResolvedValue(join(userData, 'itch'));
    await callHost(bridge, BUILD_CHANNELS.chooseFolder, 'itch');
    expect(await callHost(bridge, BUILD_CHANNELS.run)).toMatchObject({ outputDir: join(userData, 'itch'), profile: { id: 'itch', name: 'Itch' } });
  });

  it('answers what a window reads, a size with no assets refused at its place', () => {
    const answer = {
      profile: { id: 'web', name: 'Web' },
      outputDir: '/out',
      sceneCount: 1,
      assetCount: 1,
      size: { total: 10, player: 4, scenes: 2, assets: { texture: 4, 'sample.signal': 0 } },
      modules: [{ id: 'sparks', because: 'a scene or a prefab holds a spark' }],
      warnings: [],
    };
    expect(decodeBuildResult(structuredClone(answer))).toEqual({ ok: true, value: answer });
    const { assets: _assets, ...size } = answer.size;
    const refused = decodeBuildResult({ ...answer, size });
    expect(refused.ok ? [] : refused.diagnostics.map(({ path, message }) => `${path.join('.')}: ${message}`)).toEqual(['size.assets: is missing']);
  });
});

describe('a profile’s folder', () => {
  it('is picked in a dialog, kept on this computer and out of the project, and offered again', async () => {
    // `project.json` is shared with the game, and the folder is a path on the
    // author's disk: their home folder, so usually their name.
    const { project, userData, pickFolder, openWindow } = await desk();
    const { bridge } = openWindow();
    const folder = join(userData, 'Races for the web');
    pickFolder.mockResolvedValueOnce(folder);

    expect(await callHost(bridge, BUILD_CHANNELS.chooseFolder, 'web')).toBe(folder);
    expect(await callHost(bridge, BUILD_CHANNELS.folders)).toEqual({ web: folder });
    expect(await readFile(join(project.path, PROJECT_FILE_NAME), 'utf8')).not.toContain('Races for the web');

    // Dismissed: the one kept stays.
    expect(await callHost(bridge, BUILD_CHANNELS.chooseFolder, 'web')).toBeNull();
    expect(await callHost(bridge, BUILD_CHANNELS.folders)).toEqual({ web: folder });
    expect(pickFolder.mock.calls.map(([, { defaultPath, buttonLabel }]) => [defaultPath, buttonLabel])).toEqual([
      [undefined, 'Choose'],
      [folder, 'Choose'],
    ]);
  });

  it('is shown by the profile, its page selected, and refused for one never chosen', async () => {
    // The renderer naming a path and the main process opening it in the file
    // manager is a hole: a window names a profile, and the folder is the main's.
    const { userData, pickFolder, shown, openWindow } = await desk();
    const { bridge } = openWindow();
    pickFolder.mockResolvedValue(join(userData, 'web'));
    await callHost(bridge, BUILD_CHANNELS.chooseFolder, 'web');

    await callHost(bridge, BUILD_CHANNELS.reveal, 'web');
    expect(shown).toEqual([join(userData, 'web', 'index.html')]);
    await expect(callHost(bridge, BUILD_CHANNELS.reveal, tmpdir())).rejects.toThrow('No output folder is chosen for the profile');
    expect(shown).toHaveLength(1);
  });
});
