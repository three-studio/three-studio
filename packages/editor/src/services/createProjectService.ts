import {
  decodeScene,
  editorAssetCacheIdleBudget,
  findScene,
  formatDiagnostics,
  sameData,
  serializeScene,
  type AssetEntry,
  type ProjectContents,
  type RefusedFile,
  type SceneId,
} from '@three-studio/core';
import { SCRIPT_CHANNELS, callHost, type StudioBridge } from '@three-studio/host-api';
import { AssetCache, scriptTypings, type RuntimeRegistries } from '@three-studio/runtime';
import { createStore } from 'zustand';
import { ipcErrorMessage } from '../commands/ipcError';
import { reportBrokenReferences } from '../state/brokenReport';
import { reportRefusals } from '../state/refusalReport';
import { reloadedSince, type AssetsService } from './assets';
import type { DialogsService } from './dialogs';
import { selectSceneUnsaved, type DocumentsService } from './documents';
import type { NotificationsService } from './notifications';
import type { PlayService } from './play';
import { selectSceneName, type ProjectService, type ProjectState } from './project';
import type { ScriptsService } from './scripts';
import type { SettingsService } from './settings';

const MEBIBYTE = 1024 * 1024;

/** The scene a window shows, and the file it is saved to. */
type SceneShown = Pick<ProjectState, 'sceneId' | 'scenePath'>;

/**
 * Puts a scene in the window's address, so that a reload — in development, or
 * after a crash — reopens the window on the scene it shows; see `windows.ts`
 * for why the scene lives in the URL at all. Replaced, not pushed: the window
 * has no history to go back through.
 */
function showInAddress(sceneId: SceneId): void {
  const url = new URL(window.location.href);
  url.searchParams.set('scene', sceneId);
  window.history.replaceState(null, '', url);
}

/** The window's project service: it loads the scene document, saves it, and switches to another. */
export function createProjectService(
  registries: RuntimeRegistries,
  host: StudioBridge,
  {
    assets,
    scripts,
    notifications,
    documents,
    dialogs,
    play,
    settings,
  }: {
    readonly settings: SettingsService;
    readonly assets: AssetsService;
    readonly scripts: ScriptsService;
    readonly notifications: NotificationsService;
    readonly documents: DocumentsService;
    readonly dialogs: DialogsService;
    readonly play: PlayService;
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
  const idleBudgetBytes = (): number => settings.get(editorAssetCacheIdleBudget) * MEBIBYTE;
  const cache = new AssetCache(registries, { resolver: assets.resolver, idleBudgetBytes: idleBudgetBytes() });
  // An asset to load again — new settings, a file changed on disk — is forgotten
  // at once, before any frame takes a hold — synchronously, as the store tells —
  // so that the edit view and Play, following the same count, load it afresh
  // through the resolver's new settings, copy and URL.
  let reloadsSeen = 0;
  assets.store.subscribe(({ reloads }) => {
    if (reloads.count === reloadsSeen) return;
    for (const assetId of reloadedSince(reloads, reloadsSeen)) cache.invalidate(assetId);
    reloadsSeen = reloads.count;
  });
  // The person's budget, as Three Studio's settings are loaded and each time
  // it changes: a lower one evicts at once. Not on every settings change —
  // trimming is a walk of the idle entries.
  settings.store.subscribe(({ application }, previous) => {
    if (application.get(editorAssetCacheIdleBudget) !== previous.application.get(editorAssetCacheIdleBudget)) {
      cache.setIdleBudgetBytes(idleBudgetBytes());
    }
  });

  /** The scripts the last build was asked for, each the entry the assets then held. */
  let built: readonly AssetEntry[] = [];
  /**
   * Compiles the scripts when one came, changed, moved or went, whoever did it:
   * the Inspector draws a script's declared properties from its compiled class,
   * so a field declared in another program shows without a Play. An entry
   * nothing changed is the same object, so this compares no contents.
   */
  const buildScripts = (): void => {
    const listed = assets.byKind('script');
    if (listed.length === built.length && listed.every((entry, at) => entry === built[at])) return;
    built = listed;
    void scripts.build();
  };

  /** The scenes the project lists as unreadable, and every file this window has named as one, as it then was. */
  let refusedScenes: readonly RefusedFile[] = [];
  let named: readonly RefusedFile[] = [];
  /** Names the files that cannot be read and were not a moment ago: all of them as the project opens, then each as it comes. */
  const nameRefusals = (): void => {
    const { manifest, libraries } = assets.store.getState();
    const documents = [...libraries.values()].flatMap((library) => [...library.refused.values()]);
    const refused = [...refusedScenes, ...manifest.refused, ...documents];
    const known = named;
    named = refused;
    reportRefusals(notifications, refused.filter((file) => !known.some((one) => sameData(one, file))));
  };

  /**
   * Where the window's scene now is: renamed outside, it would be saved back
   * under the name it had, two files with one id. The file it is shown from
   * stays while it holds that scene, a copy beside it coming first in the list
   * or not; a scene no longer listed keeps its path, for the next save to bring
   * its file back.
   */
  const sceneIn = (scenes: ProjectContents['scenes']): SceneShown => {
    const { sceneId, scenePath } = get();
    const stays = sceneId === null || scenes.some((scene) => scene.id === sceneId && scene.path === scenePath);
    return { sceneId, scenePath: stays ? scenePath : (findScene(scenes, sceneId)?.path ?? scenePath) };
  };

  /**
   * Follows `project.json` and the scene list to what they now are. The same as
   * what is held, they replace nothing: every focus of a window answers with
   * them, and a list replaced draws its menus again.
   */
  const takeOn = ({ project, scenes, refusedScenes: refused }: ProjectContents, shown: SceneShown): void => {
    const held = get();
    if (!sameData(held.project, project)) settings.adoptProject(project.settings);
    const next = { project, scenes, ...shown };
    const { sceneId, scenePath } = held;
    if (!sameData(next, { project: held.project, scenes: held.scenes, sceneId, scenePath })) set(next);
    refusedScenes = refused;
    if (following) nameRefusals();
  };

  /** Whether the project's assets have been read: until then, nothing is known to be new. */
  let following = false;
  /** What follows the assets from the moment the project's are read. */
  const followAssets = (): void => {
    following = true;
    buildScripts();
    nameRefusals();
    assets.store.subscribe((now, before) => {
      if (now.manifest === before.manifest && now.libraries === before.libraries) return;
      buildScripts();
      nameRefusals();
    });
  };

  const service: ProjectService = {
    store,
    cache,

    async open() {
      if (host.projectPath === null || get().summary !== null) return;
      try {
        // The scene id comes from the URL, so a window reloaded after a switch
        // lands on the scene it showed rather than on the project's start
        // scene. Null falls back to that start scene, which is the first open.
        service.adopt(await host.project.open(host.sceneId));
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
      refusedScenes = opened.refusedScenes;
      void assets.refresh().then(() => {
        reportBrokenReferences(registries, documents, assets.store.getState().manifest);
        followAssets();
      });
      // The scripts' typings, for an editor of the author's own, written from
      // these registries: the main process activates no runtime part, and cannot
      // know what a module gives scripts. An aid and not the project: one that
      // cannot be written leaves the project open, as it always did.
      void callHost(host, SCRIPT_CHANNELS.writeTypings, scriptTypings(registries)).catch(() => undefined);
      settings.adoptProject(opened.project.settings);
      set({
        summary: opened.summary,
        project: opened.project,
        scenes: opened.scenes,
        sceneId: opened.sceneId,
        scenePath: opened.scenePath,
        error: null,
      });
    },

    async setSettings(change) {
      const project = await host.project.setSettings(change);
      settings.adoptProject(project.settings);
      set({ project });
    },

    adoptContents(contents) {
      takeOn(contents, sceneIn(contents.scenes));
    },

    retarget(contents, scene) {
      showInAddress(scene.id);
      takeOn(contents, { sceneId: scene.id, scenePath: scene.path });
    },

    async openScene(sceneId) {
      // The checked row of Open Scene ▸: nothing to open, so nothing to ask.
      if (sceneId === get().sceneId) return;
      try {
        // Shown in another window, which comes forward: nothing is saved or
        // asked here for a scene this window will not show.
        if (await host.project.focusScene(sceneId)) return;
        // Saved where they stand and left open, so that a Cancel below leaves
        // the person in them; what is still unsaved is the scene's work.
        await documents.savePrefabs();
        if (selectSceneUnsaved(documents.store.getState())) {
          const answer = await dialogs.askToSave({
            title: `Save changes to "${selectSceneName(get()) ?? 'Scene'}"?`,
            message: `Opening "${findScene(get().scenes, sceneId)?.name ?? 'the scene'}" discards them otherwise.`,
          });
          if (answer === 'cancel') return;
          if (answer === 'save') {
            await service.save();
            // Said where every failed save is, and the work stays on screen.
            if (get().error !== null) return;
          }
        }
        const target = findScene(get().scenes, sceneId);
        if (!target) throw new Error('That scene is not in the project any more.');
        const decoded = decodeScene(registries, await host.project.readScene(target.path));
        if (!decoded.ok) {
          reportRefusals(notifications, [{ path: target.path, diagnostics: decoded.diagnostics }]);
          return;
        }
        // A file edited outside the editor can hold another scene than the one
        // the list found there; shown, this window would be on an id its
        // document does not carry, and so would the main's table.
        if (decoded.value.id !== sceneId) {
          throw new Error(`${target.path} now holds another scene, "${decoded.value.name}". Nothing was changed.`);
        }
        // The claim, last: another window may have come to show the scene
        // while this one asked and read. That one is brought forward instead.
        if (!(await host.project.switchScene(sceneId))) return;
        // The game ran the scene that is leaving. The prefabs, saved above,
        // go with the scene they were opened over.
        if (play.store.getState().playState !== 'stopped') play.stop();
        documents.load(decoded.value);
        showInAddress(sceneId);
        set({ sceneId, scenePath: target.path });
        reportBrokenReferences(registries, documents, assets.store.getState().manifest);
      } catch (cause) {
        notifications.push({ kind: 'error', title: 'Could not open the scene', description: ipcErrorMessage(cause) });
      }
    },

    async save() {
      const { scenePath } = get();
      if (scenePath === null) return;

      // Every open document, and the person stays where they are: Save used to
      // leave Prefab Mode first, so Cmd+S in a prefab closed it behind them.
      // A prefab that fails to write stops the save before the scene's.
      await documents.savePrefabs();

      set({ saving: true, error: null });
      try {
        const { content, revision } = documents.store.getState().scene;
        await host.project.saveScene(scenePath, serializeScene(registries, content));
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
