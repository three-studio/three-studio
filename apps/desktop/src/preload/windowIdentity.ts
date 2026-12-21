import { isSceneId, type SceneId } from '@three-studio/core';
import type { WindowRole } from '@three-studio/host-api';

/*
 * What a window is, worked out before the first render.
 *
 * The preload has to answer this without asking the main process: a round trip
 * would paint the launcher shell for a frame inside the editor window, and the
 * other way round. So it reads what it was handed — argv and the URL — and the
 * reading is the whole of the logic in that file.
 *
 * Here rather than in `preload/index.ts` because that file imports `electron`
 * and reads two globals, so nothing could run these rules without a window to
 * host them. They are two string operations and a default.
 */

/**
 * What a window may be. Total, so a role added to the union is refused here
 * until it is named.
 *
 * Asked with `Object.hasOwn` rather than `in`, and the test for that is not
 * theatre: `in` walks the prototype chain, so `--studio-role=toString` answered
 * yes and the window came up as an editor.
 */
const WINDOW_ROLES: Record<WindowRole, true> = { launcher: true, editor: true };

function isWindowRole(value: string): value is WindowRole {
  return Object.hasOwn(WINDOW_ROLES, value);
}

/**
 * A value the main process put in `additionalArguments`.
 *
 * **Only the first `=` separates**, because a value may contain one — a project
 * path can. The `=` in the prefix is also what keeps `--studio-projector=x`
 * from answering a question about `studio-project`.
 */
function argValue(argv: readonly string[], name: string): string | null {
  const prefix = `--${name}=`;
  const found = argv.find((argument) => argument.startsWith(prefix));
  return found === undefined ? null : found.slice(prefix.length);
}

/**
 * A value the main process put in the window's URL.
 *
 * The scene comes this way rather than through argv because argv is replayed
 * verbatim by `webContents.reload()`, and the scene is the one thing about a
 * window that changes. Role and project stay in argv: they are fixed for the
 * life of the window.
 */
function queryValue(search: string, name: string): string | null {
  return new URLSearchParams(search).get(name);
}

export interface WindowIdentity {
  windowRole: WindowRole;
  projectPath: string | null;
  sceneId: SceneId | null;
  /** The smoke harness drives this window; see `StudioBridge.smoke`. */
  smoke: boolean;
}

/**
 * Which window this is, which project it holds, and which scene it opens on.
 *
 * **Anything that is not a role is the launcher**, which is the recoverable
 * half of getting this wrong: a window with no project showing the picker is a
 * click away from being useful, and one coming up in the editor with nothing to
 * edit is not. It used to be a cast, so only a *missing* role fell back — and
 * `Root.tsx` asks `=== 'launcher'`, which means every other string, typo
 * included, rendered the editor.
 */
export function windowIdentity(argv: readonly string[], search: string): WindowIdentity {
  const role = argValue(argv, 'studio-role');
  const scene = queryValue(search, 'scene');
  return {
    windowRole: role !== null && isWindowRole(role) ? role : 'launcher',
    projectPath: argValue(argv, 'studio-project'),
    // Checked where it enters: it is text out of a URL, which anybody may edit,
    // and `?scene=` names no scene — it is the same as no `scene` at all.
    sceneId: isSceneId(scene) ? scene : null,
    // In argv like the role: fixed for the window's life, and replayed by a
    // reload. A switch with no value, so only the exact argument counts.
    smoke: argv.includes('--studio-smoke'),
  };
}
