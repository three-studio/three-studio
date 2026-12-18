import { createStudioBridge, isPlatform, type Platform } from '@three-studio/host-api';
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { windowIdentity } from './windowIdentity';

/**
 * What this window is, read from what it was handed.
 *
 * Through argv and the URL rather than over IPC because the renderer needs its
 * role before the first render: asking for it would paint the launcher shell
 * for a frame inside the editor window, and vice versa. The reading is in
 * `windowIdentity.ts`, where it can be run without a window.
 */
const identity = windowIdentity(process.argv, location.search);

/** The platform the window runs on, checked: Node names more than the three Electron ships for. */
function platformOf(name: string): Platform {
  if (isPlatform(name)) return name;
  throw new Error(`Three Studio runs on macOS, Windows and Linux, not on ${name}.`);
}

/*
 * Everything the renderer is allowed to reach in the main process goes through
 * this object, and this file is only its wiring: the calls, their channels and
 * the decoding of every reply and event are `@three-studio/host-api`'s, so that
 * the window's own world never holds a reply nobody checked. Each addition there
 * widens the surface a project file or user script can attack.
 */
contextBridge.exposeInMainWorld(
  'studio',
  createStudioBridge(
    {
      invoke: (name, args) => ipcRenderer.invoke(name, ...args),
      send: (name, value) => ipcRenderer.send(name, value),
      on: (name, listener) => {
        const handler = (_event: unknown, value: unknown) => listener(value);
        ipcRenderer.on(name, handler);
        return () => ipcRenderer.off(name, handler);
      },
      pathForFile: (file) => webUtils.getPathForFile(file),
    },
    {
      ...identity,
      platform: platformOf(process.platform),
      versions: {
        electron: process.versions.electron ?? '',
        chrome: process.versions.chrome ?? '',
        node: process.versions.node ?? '',
      },
    },
  ),
);
