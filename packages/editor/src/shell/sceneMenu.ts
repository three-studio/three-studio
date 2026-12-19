import { SCENES_DIR, findScene, type SceneEntry, type SceneId } from '@three-studio/core';
import { contextForScene, type Command, type EditorContext } from '../commands/command';
import { openScene, openSceneInNewWindow } from '../commands/sceneFileCommands';
import { isStartScene } from '../commands/sceneFiles';
import type { MenuEntry, MenuItem } from '@three-studio/ui';
import { commandEntry } from './commandEntry';

/*
 * The Scene menu's two lists of files: Open Scene ▸ and Open in New Window ▸,
 * built with the menu, one row per file under `scenes/`.
 *
 * Pure in the sense `menus.ts` is: no React, no subscription, nothing run while
 * the rows are built, so they can be built in node. Each row is its command's
 * (label, key, verdict and body) aimed at one file, read from the stores when
 * the menu is built. What this file decides is which row is checked, what a
 * row says beside its name — and it builds the one row no command can: a
 * shadowed file's.
 */

/**
 * Open Scene ▸: one row per file, the window's checked and still offered. A
 * submenu rather than rows at the top, so that the actions keep their places
 * however many scenes the project has; it is there with one scene too.
 */
export function openSceneRows(context: EditorContext): MenuEntry[] {
  const { scenes, sceneId } = context.services.project.store.getState();
  // The file that wins the window's id, which is the one the title names. A
  // shadowed file carrying the same id is not checked: the id never opens it.
  const current = sceneId === null ? undefined : findScene(scenes, sceneId);
  return sceneRows(context, openScene).map((row) => ({ ...row, checked: row.key === current?.path }));
}

/**
 * Open in New Window ▸: every window holds one scene, so another scene means
 * another window. The rows that can act there, filtered on the verdict each
 * row already carries: the command's, which refuses this window's own scene,
 * and the shadowed file's, which nothing can open. Not a `.filter` writing
 * those conditions in its own words, which is where they were, beside a
 * `disabled` that said only half of them.
 *
 * With no row the submenu is left out rather than greyed: a greyed heading that
 * opens an empty list on hover is worse than no heading. That is a project with
 * one scene, and also one whose other file only shadows this window's.
 */
export function elsewhereSceneRows(context: EditorContext): MenuEntry[] {
  return sceneRows(context, openSceneInNewWindow).filter((row) => !row.disabled);
}

/**
 * One row per file under `scenes/`, in the list's order: the gesture aimed at
 * each file in turn.
 *
 * Keyed by path, the one thing that is unique on disk — two files can share a
 * name, and two can share an id — while the gesture still aims at the id.
 */
function sceneRows(context: EditorContext, command: Command): MenuItem[] {
  const { scenes, project } = context.services.project.store.getState();
  const startScene = project?.startScene ?? null;
  const homonyms = repeatedNames(scenes);
  return scenes.map((entry) => {
    const detail = rowDetail(entry, homonyms.has(entry.name), startScene);
    if (entry.shadowedBy !== null) {
      /*
       * The one row built by hand. An id names the first file that claims it,
       * so no context can aim at this one: the command's row for its id
       * carried the winner's name and opened the winner, which showed one
       * scene twice and this file nowhere. Listed all the same, greyed, under
       * its own name: a file missing from the menu is far harder to find than
       * one shown with the reason beside it.
       */
      return { key: entry.path, label: entry.name, detail, disabled: true };
    }
    return { ...commandEntry(command, contextForScene(context.registries, context.services, entry.id)), key: entry.path, detail };
  });
}

/** The names that two entries or more carry, compared exactly. */
function repeatedNames(scenes: readonly SceneEntry[]): Set<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { name } of scenes) (seen.has(name) ? repeated : seen).add(name);
  return repeated;
}

/**
 * What a scene's row says beside its name: `folder · state`.
 *
 * The folder first, because it completes the name, and only on a homonym —
 * anywhere else it is noise, and two rows that read alike are the only case it
 * settles. Not even then at the top of `scenes/`: the other homonym's folder
 * already tells the two apart. `Boss` and `boss` are not homonyms, since they
 * already read differently.
 *
 * Then the state: `start` or `duplicate id`, never both, since a shadowed file
 * is never the start scene. So a row says two things at most: `old · start`.
 */
function rowDetail(entry: SceneEntry, homonym: boolean, startScene: SceneId | null): string | undefined {
  const said = [
    homonym ? entry.path.slice(`${SCENES_DIR}/`.length, entry.path.lastIndexOf('/')) : '',
    isStartScene(entry, startScene) ? 'start' : '',
    entry.shadowedBy === null ? '' : 'duplicate id',
  ].filter((part) => part !== '');
  return said.length > 0 ? said.join(' · ') : undefined;
}
