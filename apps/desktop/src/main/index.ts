import * as audioBackend from '@three-studio/audio/backend';
import * as audioCore from '@three-studio/audio/core';
import { activateCore } from '@three-studio/core';
import * as devicesBackend from '@three-studio/devices/backend';
import * as devicesCore from '@three-studio/devices/core';
import { DEVICE_EVENTS } from '@three-studio/devices/host-api';
import * as environmentCore from '@three-studio/environment/core';
import { EVENTS, hearEvent, sendEvent, serveChannels, type HostEvent, type HostHandle } from '@three-studio/host-api';
import * as particlesCore from '@three-studio/particles/core';
import * as physicsCore from '@three-studio/physics/core';
import * as playerControllerCore from '@three-studio/player-controller/core';
import { activateBackend, createBackendRegistries } from '@three-studio/project';
import * as projectBuildBackend from '@three-studio/project-build/backend';
import * as projectBuildCore from '@three-studio/project-build/core';
import * as render3dBackend from '@three-studio/render3d/backend';
import * as render3dCore from '@three-studio/render3d/core';
import * as scriptingBackend from '@three-studio/scripting/backend';
import * as scriptingCore from '@three-studio/scripting/core';
import * as waterCore from '@three-studio/water/core';
import { BrowserWindow, app, session as webSession, ipcMain, type IpcMainEvent } from 'electron';
import { createAppData } from './appData';
import { createAppSettings } from './appSettings';
import { createBackendHost, serveContributed } from './backend';
import { createHandlers, type CallEvent } from './ipc';
import { handleAssetProtocol, handleImportProtocol, registerAssetScheme } from './protocol';
import { applyContentSecurityPolicy } from './security';
import { createSession } from './session';
import { followWithSmokeDevice, runSmokeTest } from './smoke';
import { createWindows } from './windows';

// Must happen before the app is ready, or the scheme is treated as insecure
// and loaders cannot fetch through it.
registerAssetScheme();

/*
 * A software GPU, for a machine that has none.
 *
 * A CI runner has no graphics hardware, and Chromium will not fall back to
 * SwiftShader for WebGL on its own — software rendering is blocklisted, so the
 * canvas comes up with no context at all and three's `WebGPURenderer` has
 * nothing left to fall back to. What that produces is not a crash: it is a
 * window with the whole editor chrome painted and zero triangles in it, which
 * is exactly the "looks like it works" failure the harness exists to catch.
 *
 * Its own variable rather than part of `STUDIO_SMOKE`, because a developer's
 * machine has a GPU and forcing software rendering there would measure
 * something nobody ships. Must be set before the app is ready; switches
 * appended after that are ignored.
 */
if (process.env['STUDIO_SMOKE_SOFTWARE_GPU']) {
  app.commandLine.appendSwitch('use-gl', 'angle');
  app.commandLine.appendSwitch('use-angle', 'swiftshader');
  app.commandLine.appendSwitch('enable-unsafe-swiftshader');
}

const isDev = !app.isPackaged;

void app.whenReady().then(async () => {
  applyContentSecurityPolicy(webSession.defaultSession, isDev);

  // The process's own, for as long as it runs: core and the backend, since what
  // the main process does with a component is decode it, and none of it runs a
  // game.
  const registries = createBackendRegistries();
  activateCore(registries);
  // The modules' core parts too: the main process decodes scenes, and reads
  // which assets each component names for an export.
  audioCore.activate(registries);
  devicesCore.activate(registries);
  particlesCore.activate(registries);
  projectBuildCore.activate(registries);
  render3dCore.activate(registries);
  environmentCore.activate(registries);
  physicsCore.activate(registries);
  playerControllerCore.activate(registries);
  scriptingCore.activate(registries);
  waterCore.activate(registries);
  activateBackend(registries);
  audioBackend.activate(registries);
  devicesBackend.activate(registries);
  projectBuildBackend.activate(registries);
  render3dBackend.activate(registries);
  scriptingBackend.activate(registries);

  // What the process remembers and the windows it shows: made here, once, and
  // handed to whatever reads them, so that no module holds either.
  //
  // Every project it opens is given the registries, and who hears that its assets
  // changed: every editor window, the one that asked included.
  const session = createSession({
    registries,
    onAssetsChanged: (delta) => toEditors(EVENTS.assetsChanged, delta),
  });
  const windows = createWindows({
    session,
    // The project closes with its last editor window, whatever closed it.
    onProjectLeft: () => {
      // Any import still open goes with it.
      session.release();
      // Then what the features hold of it: the device server serves its files.
      projectLeft();
    },
    // At each focus, with no throttle: a look that finds nothing is a few tens
    // of milliseconds for thousands of assets, during which this process goes
    // on answering. The assets it finds changed are told on their own.
    onEditorFocus: () => {
      void session.rescan().then((contents) => {
        if (contents !== null) toEditors(EVENTS.projectChanged, contents);
      });
    },
  });
  handleAssetProtocol(session);
  handleImportProtocol(session);

  // A hidden window standing in for a phone, for the smoke harness. See
  // `followWithSmokeDevice`.
  const smokeDevice = process.env['STUDIO_SMOKE_DEVICE'] ? followWithSmokeDevice(DEVICE_EVENTS.changed) : null;

  // Every editor window alike, by a message's wire name: the kernel's events,
  // and those the features tell.
  const sendEditors = (name: string, value: unknown): void => {
    for (const editor of windows.editorContents()) {
      if (!editor.isDestroyed()) editor.send(name, value);
    }
    smokeDevice?.send(name, value);
  };
  const toEditors = <T>(event: HostEvent<T>, payload: T): void => sendEvent({ send: sendEditors }, event, payload);

  // Three Studio's own files, read and written by this process alone. What a
  // file not read says goes to every window, the launcher's included: any of
  // them may be the one that asked for it.
  const toWindows = <T>(event: HostEvent<T>, payload: T): void => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) sendEvent(win.webContents, event, payload);
    }
  };
  const appData = createAppData(app.getPath('userData'), (notice) => toWindows(EVENTS.appDataRefused, notice));
  const appSettings = createAppSettings(appData, registries, (json) => toEditors(EVENTS.settingsChanged, json));

  // What the features' handlers work with, one for the process: a service one
  // of them keeps, the device server first, is made on it at its first use.
  const { host, projectLeft } = createBackendHost({
    registries,
    // Packaged, in the app's resources; in development, the workspace build,
    // found by walking up from the app path.
    playerRoots: [process.resourcesPath, app.getAppPath()],
    project: () => session.requireProject(),
    appData,
    settings: appSettings,
    send: sendEditors,
    showInFileManager: (path) => windows.showItemInFolder(path),
    trace: (line) => {
      if (isDev) console.log(line);
    },
  });

  const handlers = createHandlers({
    registries,
    session,
    windows,
    appData,
    appSettings,
    trace: (line) => {
      if (isDev) console.log(`[windows] ${line}`);
    },
  });
  // Each channel once, its arguments decoded before its handler runs.
  const register = (name: string, handle: HostHandle<CallEvent>): void =>
    ipcMain.handle(name, (event, ...args: unknown[]) => handle(event, args));
  serveChannels(handlers, register);
  serveContributed(registries, host, windows, register);
  // The one thing a window says without asking: whether it holds unsaved work.
  ipcMain.on(
    EVENTS.setDirty.name,
    hearEvent(EVENTS.setDirty, (event: IpcMainEvent, dirty) => session.setDirty(event.sender.id, dirty)),
  );

  app.on('window-all-closed', () => {
    // Every platform, macOS included: closing the last window means leaving.
    // Except between projects: every editor window has to be gone before the
    // next one is built, because any of their prompts may still cancel, and that
    // gap would otherwise read here as "the user closed the last window".
    if (!windows.isTransitioning()) app.quit();
  });

  // The check can start in either window. Given a project it boots straight
  // into the editor, because driving the launcher through a picker from a
  // script is a test of the picker, not of what is being checked.
  // Nothing is open yet, so neither call can be the "already editing" case that
  // returns null — but the check keeps that assumption out of the type system's
  // way if this ever moves.
  const smokeProject = process.env['STUDIO_SMOKE_PROJECT'];
  const win = smokeProject ? await windows.openEditor(smokeProject) : windows.openLauncher();
  if (process.env['STUDIO_SMOKE'] && win) runSmokeTest(win, windows);

  app.on('activate', () => {
    // macOS only, and only reachable while the app is still running with every
    // window closed — which this app does not do, since closing the launcher
    // quits. Kept as the belt to that brace.
    if (BrowserWindow.getAllWindows().length === 0) windows.openLauncher();
  });
});
