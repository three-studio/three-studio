import type { EditorRegistries } from './registries';
import type { DockviewApi } from 'dockview-react';
import { dockApi } from './shell/dockApi';
import { useConsoleStore } from './state/consoleStore';
import { useDeviceStore } from './state/deviceStore';
import { useDocumentStore } from './state/documentStore';
import { useEditorStore } from './state/editorStore';
import { usePrefabModeStore } from './state/prefabModeStore';
import { useViewportStore } from './state/viewportStore';
import type { EditorServices } from './services/services';

/** The stores `installDevtools` puts on `window.__studioStores`. */
export interface StudioDevtools {
  readonly console: typeof useConsoleStore;
  readonly devices: typeof useDeviceStore;
  readonly document: typeof useDocumentStore;
  readonly editor: typeof useEditorStore;
  readonly prefabMode: typeof usePrefabModeStore;
  readonly viewport: typeof useViewportStore;
}

/*
 * Declared rather than cast, so that the writes below need no assertion and a
 * script reading them — the perf harness's page functions — is typechecked
 * against the editor's real types: a field renamed here breaks the typecheck,
 * not a run. Optional, because they exist only once `installDevtools` has run.
 */
declare global {
  interface Window {
    __studioStores?: StudioDevtools;
    /** The window's registries, which the store actions that decode or expand take. */
    __studioRegistries?: EditorRegistries;
    /**
     * The window's services: the viewport (`viewport.current()`) and its clock
     * through it, Play, the project, the assets, the import dialog, the scripts
     * and the audio.
     */
    __studioServices?: EditorServices;
    readonly __studioDockApi?: DockviewApi | null;
  }
}

/**
 * Exposes the services, the stores and the dock on `window`, in development and
 * in a window the smoke harness drives.
 *
 * Zustand stores are module singletons with no DOM presence, so without this
 * neither the browser devtools console nor the headless smoke check can read or
 * drive editor state. The harness's window gets them in a production build
 * too: that build is the one measured, and without them neither draw calls,
 * GPU memory nor Play can be read there. A production window the harness does
 * not drive installs nothing.
 */
export function installDevtools(registries: EditorRegistries, services: EditorServices): void {
  if (!import.meta.env.DEV && !window.studio.smoke) return;

  // Beside the stores, because a page function driving them needs them: the
  // actions that read a prefab or a scene — `refresh`, `adopt` — take them.
  window.__studioRegistries = registries;
  // The viewport among them, read through `viewport.current()`, which never
  // creates it — creation asks for a GPU device — and answers null until
  // something has; and the clock every node material reads, as its `time`.
  // Play too: pressed and stopped, its facts read, and what a device launch
  // would send (`play.launchSnapshot()`) — nothing else can say whether a
  // launch from Prefab Mode or during Play carries the unsaved edits it should,
  // short of a phone. The import dialog's `open`, the one path assets take into
  // a project, so the headless check can start one; and the audition
  // (`audio.preview`), the only way to ask "is the editor making a noise, and
  // about which asset".
  window.__studioServices = services;
  window.__studioStores = {
    console: useConsoleStore,
    devices: useDeviceStore,
    document: useDocumentStore,
    editor: useEditorStore,
    prefabMode: usePrefabModeStore,
    viewport: useViewportStore,
  };

  // Dockview owns the layout imperatively and publishes nothing to React, so
  // this is the only way to inspect it or to open a panel from a check. Null
  // until the dock has mounted.
  Object.defineProperty(window, '__studioDockApi', { get: dockApi, configurable: true });
}
