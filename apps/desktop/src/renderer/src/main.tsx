import * as audioCore from '@three-studio/audio/core';
import * as audioEditor from '@three-studio/audio/editor';
import * as audioRuntime from '@three-studio/audio/runtime';
import { activateCore } from '@three-studio/core';
import * as devicesCore from '@three-studio/devices/core';
import * as devicesEditor from '@three-studio/devices/editor';
import {
  Root,
  activateEditor,
  createEditorRegistries,
  createEditorServices,
  type EditorRegistries,
} from '@three-studio/editor';
import * as environmentCore from '@three-studio/environment/core';
import * as environmentEditor from '@three-studio/environment/editor';
import * as environmentRuntime from '@three-studio/environment/runtime';
import type { StudioBridge } from '@three-studio/host-api';
import * as particlesCore from '@three-studio/particles/core';
import * as particlesEditor from '@three-studio/particles/editor';
import * as particlesRuntime from '@three-studio/particles/runtime';
import * as physicsCore from '@three-studio/physics/core';
import * as physicsEditor from '@three-studio/physics/editor';
import * as physicsRuntime from '@three-studio/physics/runtime';
import * as playerControllerCore from '@three-studio/player-controller/core';
import * as playerControllerEditor from '@three-studio/player-controller/editor';
import * as projectBuildCore from '@three-studio/project-build/core';
import * as projectBuildEditor from '@three-studio/project-build/editor';
import * as playerControllerRuntime from '@three-studio/player-controller/runtime';
import * as render3dCore from '@three-studio/render3d/core';
import * as render3dEditor from '@three-studio/render3d/editor';
import * as render3dRuntime from '@three-studio/render3d/runtime';
import { activateRuntime } from '@three-studio/runtime';
import * as scriptingCore from '@three-studio/scripting/core';
import * as scriptingEditor from '@three-studio/scripting/editor';
import * as scriptingRuntime from '@three-studio/scripting/runtime';
import { OverlayProvider, createOverlayStack } from '@three-studio/ui';
import * as waterCore from '@three-studio/water/core';
import * as waterEditor from '@three-studio/water/editor';
import * as waterRuntime from '@three-studio/water/runtime';
import '@fontsource-variable/inter';
import './styles.css';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { LauncherApp } from './launcher/LauncherApp';

/*
 * The host's client, which the preload builds and exposes as `studio`. Declared
 * here, by the one file that reads it: every other part of a window is handed
 * the host — the launcher as a prop, the editor as `services.host` — so that a
 * test makes a window's worth of it, and nothing reaches for a global.
 */
declare global {
  interface Window {
    readonly studio: StudioBridge;
  }
}

const container = document.getElementById('root');
if (!container) throw new Error('#root is missing from index.html');

// The window's composition root: the one place its registries are made and
// filled. They live as long as the window, so what activating returns is never
// disposed. Nothing here accepts a hot update, so an edit to anything activated
// reloads the window rather than registering a second time.
//
// Layer by layer, the kernel's parts before the modules': a module registers
// into what the kernel has filled, and its line here is all that names it.
function editorRegistries(): EditorRegistries {
  const registries = createEditorRegistries();
  activateCore(registries);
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
  activateRuntime(registries);
  audioRuntime.activate(registries);
  particlesRuntime.activate(registries);
  render3dRuntime.activate(registries);
  environmentRuntime.activate(registries);
  physicsRuntime.activate(registries);
  playerControllerRuntime.activate(registries);
  scriptingRuntime.activate(registries);
  waterRuntime.activate(registries);
  activateEditor(registries);
  audioEditor.activate(registries);
  devicesEditor.activate(registries);
  particlesEditor.activate(registries);
  projectBuildEditor.activate(registries);
  render3dEditor.activate(registries);
  environmentEditor.activate(registries);
  physicsEditor.activate(registries);
  playerControllerEditor.activate(registries);
  scriptingEditor.activate(registries);
  waterEditor.activate(registries);
  return registries;
}

// The window's one overlay stack: every surface that covers it — a dialog, a
// menu, the asset picker — joins it, and the shortcuts, the tooltips and the
// viewport's draws read it.
const overlays = createOverlayStack();

// Two windows, not two views of one: a launcher that picks a project and an
// editor that edits it. The role arrives through the preload before the first
// render, so neither is ever painted in the wrong window — which is what asking
// for it over IPC would have cost. The launcher needs no registries: it reads
// no document, and is handed the host it asks.
//
// Deliberately no <StrictMode>: the viewport owns imperative GPU resources
// (renderer, device, physics world) and StrictMode's double mount would create
// and leak a second one on every remount.
//
// An editor window's services are made here too, from its registries, the host
// the preload built and the overlay stack, before the first render: they live
// as long as the window, as the registries do. Its Console starts capturing at
// once, so nothing logged while the window starts is missed; for the window's
// life, so the capture is never undone.
//
// An error a boundary caught is said by that boundary, not by React: a
// contribution's (`Contained`) once for the window, naming it; a region's
// (`ErrorBoundary`) with its name. React's default logs the raw error again at
// every catch, so a contribution that threw was said twice, and a second time
// at each remount — past the "once" the Console promises.
const host = window.studio;
const root = createRoot(container, { onCaughtError: () => undefined });
const render = (content: ReactNode): void => root.render(<OverlayProvider stack={overlays}>{content}</OverlayProvider>);
if (host.windowRole === 'launcher') render(<LauncherApp host={host} />);
else void editorWindow().then(render);

async function editorWindow(): Promise<ReactNode> {
  const registries = editorRegistries();
  const services = createEditorServices(registries, host, overlays);
  services.console.capture();
  // Heard before anything of Three Studio's own is read — its settings below,
  // the layouts at the first render: a file the main process did not read is
  // said once a run, to the windows open when it was asked.
  host.settings.onAppDataRefused((notice) => {
    services.notifications.push({
      kind: 'warning',
      title: `Three Studio's ${notice.file} was not read`,
      description: 'Its defaults stand; the Console says why.',
    });
    services.console.append('warn', notice.message);
  });
  // Before the first render, so that nothing is drawn with a default the
  // person changed: a snap step, a cache budget.
  await services.settings.load();
  return <Root registries={registries} services={services} />;
}
