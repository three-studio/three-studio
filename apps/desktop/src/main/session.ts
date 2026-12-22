/*
 * What the main process remembers between calls.
 *
 * Four facts, and they are together because they have the same lifetime — the
 * run of the app — and because more than one module reads each of them: the
 * handlers, the window table, the asset protocol. The main's root makes the one
 * session and hands it to each of them; a test makes its own, and what it holds
 * goes with it.
 *
 * Named for the app's session, not the import dialog's — `ImportSession` is a
 * buffer over one drop of files and lives in `import/`.
 */

export interface Session {
  /** The open project, or `null`. For a caller that has an answer for `null`. */
  project(): string | null;
  /** The open project, or a refusal. For everything the renderer can reach. */
  requireProject(): string;
  /** Called when a project is opened, in whichever window opened it. */
  adopt(projectPath: string): void;
  /** Lets go of the open project, and hands it over; `null` when none was open. */
  release(): string | null;

  /** Whether a window, by its contents' id, holds work that is not on disk. */
  setDirty(windowId: number, dirty: boolean): void;
  isDirty(windowId: number): boolean;
  /**
   * Called when a window is gone. Not when it switches scene: the window reports
   * its own unsaved state as it changes, and a switch it made leaves it clean.
   */
  forgetWindow(windowId: number): void;

  /** A folder this run exported to, which it may then reveal. */
  noteExport(directory: string): void;
  wasExported(directory: string): boolean;

  /** A device's screenshot this run saved, which it may then show. */
  noteScreenshot(path: string): void;
  wasScreenshot(path: string): boolean;
}

export function createSession(): Session {
  /*
   * The project the renderer is working in, held here rather than passed on
   * every call.
   *
   * A request that could name its own root would be a way around the project
   * sandbox: every path the renderer sends is proved to be inside *this*, and a
   * renderer that chose it would be proving nothing. It was also held a second
   * time by the asset protocol handler, kept in step by hand — one fact, two
   * copies, and the failure of them disagreeing is either an asset that will not
   * load or a scheme still serving a project that has been closed.
   */
  let project: string | null = null;

  /*
   * Which windows hold work that is not on disk, so the close guard warns about
   * the right one.
   *
   * A single boolean was enough while there was one editor window. With two, it
   * names whichever renderer spoke last: the close guard would throw away another
   * window's work, or block this one over a document it does not hold. Keyed by
   * `webContents.id` and purged when the window goes.
   */
  const unsaved = new Map<number, boolean>();

  /*
   * The build outputs this run wrote, and the whole of what makes "reveal the
   * output folder" safe.
   *
   * The renderer naming a path and the main process opening it in the file
   * manager is a hole; naming one it was handed back a moment ago is not. A
   * capability token, in the shape a `Set` already is.
   */
  const exported = new Set<string>();

  /*
   * The device screenshots this run saved, for *Show in Finder* — a set apart
   * from the exports, for the same reason, and of files rather than folders:
   * the renderer may have the file it was just handed back shown, and nothing
   * beside it.
   */
  const screenshots = new Set<string>();

  return {
    project: () => project,
    requireProject() {
      if (project === null) throw new Error('No project is open.');
      return project;
    },
    adopt(projectPath) {
      project = projectPath;
    },
    release() {
      const held = project;
      project = null;
      return held;
    },

    setDirty: (windowId, dirty) => void unsaved.set(windowId, dirty),
    isDirty: (windowId) => unsaved.get(windowId) === true,
    forgetWindow: (windowId) => void unsaved.delete(windowId),

    noteExport: (directory) => void exported.add(directory),
    wasExported: (directory) => exported.has(directory),

    noteScreenshot: (path) => void screenshots.add(path),
    wasScreenshot: (path) => screenshots.has(path),
  };
}
