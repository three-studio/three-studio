import { combineDisposables, fixedId, type Disposable } from '@three-studio/core';
import { FILE_MENU, type EditorRegistries } from '@three-studio/editor';
import { BUILD_COMMANDS, openBuild } from './commands';

/* Building a project's game, the editor part: the profiles' dialog, and the build it starts, told in a toast. */

/** Registers the build's commands and its section of the File menu. Disposing takes them out again. */
export function activate(registries: EditorRegistries): Disposable {
  return combineDisposables([
    ...BUILD_COMMANDS.map((command) => registries.commands.register(command)),
    registries.menuSections.register({ id: fixedId('menuSection', 'project-build'), menu: FILE_MENU, order: 20, entries: [openBuild.id] }),
  ]);
}
