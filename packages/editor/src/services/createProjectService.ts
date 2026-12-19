import { decodeScene, formatDiagnostics, serializeScene } from '@three-studio/core';
import type { StudioBridge } from '@three-studio/host-api';
import { AssetCache, scriptTypings, type RuntimeRegistries } from '@three-studio/runtime';
import { createStore } from 'zustand';
import { ipcErrorMessage } from '../commands/ipcError';
import { reportBrokenReferences } from '../state/brokenReport';
import { reportRefusals } from '../state/refusalReport';
import type { AssetsService } from './assets';
import type { DocumentsService } from './documents';
import type { NotificationsService } from './notifications';
import type { ProjectService, ProjectState } from './project';
import type { ScriptsService } from './scripts';

/**
 * What the window's asset cache keeps of the files nothing holds any more.
 *
 * An undo of a delete, or Stop then Play again, then finds a common model
 * where it was, with no reload; a model bigger than this is freed at once, so
 * that one huge file does not sit in memory for the rest of the session.
 */
const EDITOR_IDLE_ASSET_BYTES = 256 * 1024 * 1024;

/** The window's project service: it loads the scene document and saves it. */
export function createProjectService(
  registries: RuntimeRegistries,
  host: StudioBridge,
  {
    assets,
    scripts,
    notifications,
    documents,
  }: {
    readonly assets: AssetsService;
    readonly scripts: ScriptsService;
    readonly notifications: NotificationsService;
    readonly documents: DocumentsService;
  },
): ProjectService {
  const store = createStore<ProjectState>()(() => ({
    summary: null,
    project: null,
    scenes: [],
    sceneId: null,
    scenePath: null,
    saving: false,
    error: null,
  }));
  const { getState: get, setState: set } = store;

  const service: ProjectService = {
    store,
    cache: new AssetCache(registries, { resolver: assets.resolver, idleBudgetBytes: EDITOR_IDLE_ASSET_BYTES }),

    async open() {
      const path = host.projectPath;
      if (path === null || get().summary !== null) return;
      try {
        // The scene id comes from the URL, so a window reopened by
        // `switchScene` lands on the one it was asked for rather than on the
        // project's start scene. Null falls back to that start scene, which is
        // the first open.
        service.adopt(await host.project.open(path, host.sceneId));
      } catch (cause) {
        // Without the bridge's own words before it: a `project.json` this
        // build refuses reads as a refused scene does, the file then each fault.
        set({ error: ipcErrorMessage(cause) });
      }
    },

    adopt(opened) {
      // Decoded here rather than in the main process keeps the scene format
      // owned entirely by @three-studio/core, which the web export also uses.
      const decoded = decodeScene(registries, opened.sceneJson);
      if (!decoded.ok) {
        // Nothing of the project is taken on: the window has no scene to show,
        // and its page says which file, and every fault in it where it sits.
        set({ error: formatDiagnostics(opened.scenePath, decoded.diagnostics) });
        return;
      }
      documents.load(decoded.value);
      // Chained rather than fired and forgotten: the reports ask what the
      // project holds, and asking before the manifest lands calls every asset
      // missing — and knows of no prefab it refused.
      void assets.refresh().then(() => {
        const { manifest, refusedPrefabs } = assets.store.getState();
        reportBrokenReferences(registries, documents, manifest);
        reportRefusals(notifications, [...opened.refusedScenes, ...refusedPrefabs.values()]);
      });
      // Compiled on open, not only on Play: the inspector reads a script's
      // declared properties from the compiled class, so without this a script
      // component would show no fields until the game had been run once.
      void scripts.build();
      // The scripts' typings, for an editor of the author's own, written from
      // these registries: the main process activates core alone, and cannot
      // know what a module gives scripts. An aid and not the project: one that
      // cannot be written leaves the project open, as it always did.
      void host.scripts.writeTypings(scriptTypings(registries)).catch(() => undefined);
      set({
        summary: opened.summary,
        project: opened.project,
        scenes: opened.scenes,
        sceneId: opened.sceneId,
        scenePath: opened.scenePath,
        error: null,
      });
    },

    adoptProject: (project) => set({ project }),
    adoptContents: ({ project, scenes }) => set({ project, scenes }),

    retarget({ project, scenes }, scene) {
      const url = new URL(window.location.href);
      url.searchParams.set('scene', scene.id);
      window.history.replaceState(null, '', url);
      set({ project, scenes, sceneId: scene.id, scenePath: scene.path });
    },

    async save() {
      const { summary, scenePath } = get();
      if (!summary || scenePath === null) return;

      // Every open document, and the person stays where they are: Save used to
      // leave Prefab Mode first, so Cmd+S in a prefab closed it behind them.
      // A prefab that fails to write stops the save before the scene's.
      await documents.savePrefabs();

      set({ saving: true, error: null });
      try {
        const { content, revision } = documents.store.getState().scene;
        await host.project.saveScene({ projectPath: summary.path, scenePath, contents: serializeScene(registries, content) });
        // Clean at what was written: an edit made while the write was awaited
        // stays unsaved.
        documents.sceneSaved(revision);
      } catch (cause) {
        set({ error: cause instanceof Error ? cause.message : String(cause) });
      } finally {
        set({ saving: false });
      }
    },

    setError: (error) => set({ error }),
  };
  return service;
}
