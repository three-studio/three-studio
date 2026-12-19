import { useStore } from 'zustand';
import { DockLayout } from './shell/DockLayout';
import { MenuBar } from './shell/MenuBar';
import { CommandPalette } from './shell/CommandPalette';
import { PackageDialog } from './shell/PackageDialog';
import { ProjectSettingsDialog } from './shell/ProjectSettingsDialog';
import { PromptHost } from './shell/PromptHost';
import { StatusBar } from './shell/StatusBar';
import { TitleBar } from './shell/TitleBar';
import { ToastHost } from './shell/ToastHost';
import { Toolbar } from './shell/Toolbar';
import { useShortcuts } from './shell/useShortcuts';
import { selectSceneName } from './services/project';
import { useServices } from './servicesContext';
import { ImportDialog } from './import/ImportDialog';
import { ErrorBoundary, TooltipHost, tooltip } from '@three-studio/ui';

export function App() {
  const { project, ui } = useServices();
  const summary = useStore(project.store, (s) => s.summary);
  const sceneName = useStore(project.store, selectSceneName);
  const saveError = useStore(project.store, (s) => s.error);
  // Opened by a command — from a menu or the palette — and drawn here.
  const dialog = useStore(ui.store, (s) => s.dialog);

  useShortcuts();

  // From the list found on disk, which is where a scene's name comes from now:
  // the file is called what the scene is called.
  const scene = sceneName ?? 'Scene';

  return (
    <div className="flex h-full w-full flex-col bg-surface-0">
      {/* Each region is isolated: a failure in one must not blank the window,
          and must say which one it was. */}
      <ErrorBoundary area="Title bar">
        <TitleBar project={summary?.name ?? 'Untitled'} scene={scene} />
      </ErrorBoundary>
      <ErrorBoundary area="Toolbar">
        <Toolbar
          menuSlot={
            <ErrorBoundary area="Menu bar">
              <MenuBar />
            </ErrorBoundary>
          }
          statusSlot={<BackendChip />}
        />
      </ErrorBoundary>
      {/* Deliberately not clipped. Dockview's render overlay does park hidden
          panels below the window, but `overflow: clip` on #root already hides
          that and removes the scrollport entirely. Clipping here as well would
          also trap floating panels inside the dock region, when they are meant
          to be draggable anywhere in the window. */}
      {/* `isolate` here rather than on the dock itself: dockview's render
          overlay is a sibling of its root, so isolating the root would seal the
          splitters below the panels parked in it — see `styles.css`. */}
      <div className="relative isolate min-h-0 flex-1">
        <ErrorBoundary area="Panel layout">
          <DockLayout />
        </ErrorBoundary>
      </div>
      {saveError && (
        <div className="shrink-0 bg-error/15 px-3 py-1 text-2xs text-error" data-selectable>
          Could not save: {saveError}
        </div>
      )}
      <StatusBar />
      <CommandPalette />
      {dialog === 'projectSettings' && <ProjectSettingsDialog onClose={ui.closeDialog} />}
      {dialog === 'package' && <PackageDialog onClose={ui.closeDialog} />}
      <PromptHost />
      <ImportDialog />
      <ToastHost />
      <TooltipHost />
    </div>
  );
}

/**
 * WebGPU is the intended backend; seeing WEBGL here means the device request
 * failed and performance characteristics will differ, so it is called out
 * rather than hidden.
 */
function BackendChip() {
  const backend = useStore(useServices().viewport.store, (s) => s.backend);
  if (!backend) return null;

  return (
    <span
      {...tooltip(
        backend === 'webgpu'
          ? 'Rendering through the WebGPU backend'
          : 'WebGPU was unavailable — running on the WebGL2 fallback',
      )}
      className={`rounded-sm px-1.5 py-0.5 font-mono text-2xs ${
        backend === 'webgpu' ? 'bg-play/15 text-play' : 'bg-warn/15 text-warn'
      }`}
    >
      {backend.toUpperCase()}
    </span>
  );
}
