import {
  findScene,
  type OpenProject,
  type ProjectContents,
  type ProjectFile,
  type ProjectSummary,
  type SceneEntry,
  type SceneId,
  type SettingsJson,
} from '@three-studio/core';
import type { AssetCache } from '@three-studio/runtime';
import type { ReadonlyStore } from './store';

/*
 * The project service's shape, apart from the factory that makes it
 * (`createProjectService.ts`), which reaches the documents, Play and the
 * dialogs: see `play.ts` for why the two are kept in two files.
 */

export interface ProjectState {
  /** `null` until the project has opened. */
  readonly summary: ProjectSummary | null;
  readonly project: ProjectFile | null;
  /**
   * Every scene of the project, as the main process found them on disk.
   *
   * Held beside the project rather than in it: the list is the `scenes/`
   * directory, and this window cannot read a directory. It arrives with the
   * project and is replaced whenever the project is, so the two never describe
   * different moments.
   */
  readonly scenes: readonly SceneEntry[];
  /** Id of the scene this window edits — what every reference uses. */
  readonly sceneId: SceneId | null;
  /** Where its file is: what Save writes, Revert reads and Show in Finder shows. */
  readonly scenePath: string | null;
  /** Set while a save is in flight, and after a save that failed. */
  readonly saving: boolean;
  readonly error: string | null;
}

/** The one project this window opens, its scene, and the files it has loaded. */
export interface ProjectService {
  readonly store: ReadonlyStore<ProjectState>;
  /**
   * The project's loaded files, for every world this window draws: the edit
   * view, and Play, which finds the edit view's models already loaded. The
   * project's, because a window opens one project, once, and every world it
   * draws is of that project. Its resolver reads the assets service's manifest
   * lazily, so it stays right as assets are imported.
   */
  readonly cache: AssetCache;

  /**
   * Opens the project the window was made for, on the scene its URL names, and
   * says why on the window's page when it cannot. Nothing once a project is
   * open, or in a window made for none.
   */
  open(): Promise<void>;
  /** Takes on a project the host has opened: its scene into the document, then its assets and scripts. */
  adopt(opened: OpenProject): void;
  /**
   * Writes these project settings, by id, into `project.json`, and takes on
   * the file the main process wrote. Rejects, naming them, an id that is no
   * project setting and a value its setting refuses.
   */
  setSettings(change: SettingsJson): Promise<void>;
  /**
   * Replaces the project and its scene list together.
   *
   * What every write that can add or remove a scene hands back, what another
   * window's write arrives as, and what the look taken as a window regains focus
   * finds. Where nothing differs, nothing is replaced; a scene whose file was
   * renamed outside is saved where it now is. A settings write hands back the file
   * alone: settings cannot change the list, and a call that carried it would
   * invite one that carried a stale one.
   */
  adoptContents(contents: ProjectContents): void;
  /**
   * Same document, new file: after a Save As.
   *
   * The URL is rewritten in place so that a later reload still finds the scene
   * this window is on. By the time Save As calls this, the document
   * has taken the copy's id, so the URL and the document name the same scene,
   * and the file a reload opens is the copy.
   *
   * Renaming comes through here too, now that the file name is the name: the
   * document on screen has not changed, but its file has moved, and a window
   * that kept the old path would write the scene back under the name it had.
   */
  retarget(contents: ProjectContents, scene: SceneEntry): void;
  /**
   * Shows another scene of the project in this window, in place.
   *
   * What Open Scene, New Scene, Duplicate and Delete reach. A scene another
   * window shows brings that window forward, and nothing else happens. Otherwise
   * the open prefabs are saved, the scene's unsaved work asked about — Save,
   * Don't Save, Cancel —, the target read, and the scene claimed from the main
   * process; then the game stops and the scene document is replaced, clean and
   * empty, the prefabs open over it dropped. Everything else the window holds
   * stays: panels, Console, camera, edit world and the cache, which keeps the
   * scene left idle within its budget, so a switch back finds its files.
   */
  openScene(sceneId: SceneId): Promise<void>;
  /** Writes the document to the scene's file, a table recorded for every type the window's registries hold. */
  save(): Promise<void>;
  setError(error: string | null): void;
}

/**
 * The name of the scene this window is on, or `null` before a project has
 * opened.
 *
 * From the scene list, not the document: the file is called what the scene is
 * called, so Save As and Rename Scene… change it without touching an entity. A
 * string, so a component reading it re-renders when the name moves and not
 * each time the list is replaced around it, which any window's scene write does.
 *
 * Here once. The menu bar's title and the Inspector's scene pane each wrote it
 * out for themselves, and the Hierarchy's header would have been a third copy.
 */
export const selectSceneName = (state: Pick<ProjectState, 'scenes' | 'sceneId'>): string | null =>
  state.sceneId === null ? null : (findScene(state.scenes, state.sceneId)?.name ?? null);
