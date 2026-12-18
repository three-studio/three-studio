import { useEffect, useState } from 'react';
import { App } from './App';
import { ipcErrorMessage } from './commands/ipcError';
import { installDevtools } from './devtools';
import { layoutsLoaded, loadLayoutPreferences } from './shell/layoutStorage';
import { watchLiveReload } from './shell/liveReload';
import { loadKeyboardLayout, loadShortcutBindings } from './shell/shortcutBindings';
import { captureConsole } from './state/consoleStore';
import { watchDevices } from './state/deviceStore';
import type { EditorRegistries } from './registries';
import { RegistriesContext, useRegistries } from './registriesContext';
import type { EditorServices } from './services/services';
import { ServicesContext, useServices } from './servicesContext';
import { useProjectStore } from './state/projectStore';
import { watchUnsaved } from './state/unsaved';

// Captured at module scope so nothing logged during start-up is missed.
captureConsole();

/**
 * The editor window, with the registries its composition root made and
 * activated and the services it made from them. The launcher is the desktop
 * app's own window, which its root picks instead of this from the window's
 * role.
 */
export function Root({ registries, services }: { registries: EditorRegistries; services: EditorServices }) {
  // Once both are in hand, which is here: the devtools publish them beside the
  // stores, whose actions take them.
  useEffect(() => installDevtools(registries, services), [registries, services]);
  return (
    <RegistriesContext.Provider value={registries}>
      <ServicesContext.Provider value={services}>
        <EditorWindow />
      </ServicesContext.Provider>
    </RegistriesContext.Provider>
  );
}

function EditorWindow() {
  const registries = useRegistries();
  const services = useServices();
  const summary = useProjectStore((s) => s.summary);
  const adopt = useProjectStore((s) => s.adopt);
  const adoptContents = useProjectStore((s) => s.adoptContents);
  const error = useProjectStore((s) => s.error);
  const setError = useProjectStore((s) => s.setError);
  const [layoutsReady, setLayoutsReady] = useState(layoutsLoaded());

  // Read once, up front. dockview builds its arrangement synchronously, so
  // waiting until then would show the default layout and swap it a frame later.
  //
  // The key bindings ride along: they are read from the same directory at the
  // same moment, and a menu drawn before them would show the default key beside
  // a gesture the author has rebound. Failure on either side leaves the
  // product's own defaults, which is why neither is awaited separately.
  //
  // So does the keyboard's layout, for the same reason: the tool keys match by
  // position, and their tooltips name the key engraved there — A for Select on
  // AZERTY. Read late, the first tooltip would have said Q.
  useEffect(() => {
    if (layoutsReady) return;
    void Promise.allSettled([
      loadLayoutPreferences(),
      loadShortcutBindings(),
      loadKeyboardLayout(),
    ]).finally(() => setLayoutsReady(true));
  }, [layoutsReady]);

  // The window is created for one project and opens it itself. The launcher
  // deliberately does not: it is about to be destroyed, and reading a project
  // into a renderer with seconds to live is work thrown away.
  useEffect(() => {
    const path = window.studio.projectPath;
    if (path === null || summary !== null) return;
    void window.studio.project
      // The scene id comes from the URL, so a window reopened by `switchScene`
      // lands on the one it was asked for rather than on the project's start
      // scene. Null falls back to that start scene, which is the first open.
      .open(path, window.studio.sceneId)
      .then((opened) => adopt(registries, opened))
      // Without the bridge's own words before it: a `project.json` this build
      // refuses reads as a refused scene does, the file then each fault.
      .catch((cause: unknown) => setError(ipcErrorMessage(cause)));
  }, [registries, adopt, setError, summary]);

  // Another window may add, rename or remove a scene at any moment, and this
  // window holds a copy of the project taken when it opened.
  useEffect(() => window.studio.project.onProjectChanged(adoptContents), [adoptContents]);

  // The device server is the app's, not this window's: another window, or a
  // project's script, may start or stop it at any moment.
  useEffect(() => watchDevices(), []);

  // Relaunches the devices a second after each change made here, while live
  // reload is on and the devices run this window's launch.
  useEffect(() => watchLiveReload(registries, services), [registries, services]);

  // The main process needs the unsaved state to warn before closing; it has no
  // other view into the document.
  useEffect(() => watchUnsaved(), []);

  // What stopped the project opening: its file, or the scene's, and every
  // fault in it, as the decoder wrote them — kept to their lines, and
  // selectable, since a refusal is something to copy into an issue.
  if (error !== null && summary === null) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-surface-0 p-8">
        <div className="flex max-w-2xl flex-col gap-3">
          <h1 className="text-sm font-semibold text-error">This project could not be opened</h1>
          <pre className="whitespace-pre-wrap break-words font-mono text-2xs text-ink" data-selectable>
            {error}
          </pre>
        </div>
      </div>
    );
  }

  // Blank until the project and the dock arrangement are both in hand. Both are
  // read at start-up and neither takes long enough to be worth a spinner.
  if (summary === null || !layoutsReady) return <div className="h-full w-full bg-surface-0" />;
  return <App />;
}
