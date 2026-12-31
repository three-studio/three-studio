import { EDITOR_CATEGORY, PROJECT_CATEGORY, fixedId } from '@three-studio/core';
import { packageDialog } from '../shell/PackageDialog';
import { settingsDialog } from '../shell/SettingsDialog';
import { defineCommand, type Command } from './command';

/*
 * The gestures on the project as a whole: opening another, closing this one,
 * packaging it, its settings. Rows written in the File and Edit menus until
 * they became commands, so the palette offers them as the menus do.
 */

/**
 * Another project, in place of this one.
 *
 * A window belongs to one project, so opening another replaces this window
 * rather than reloading inside it. The main process closes this one — running
 * the unsaved-changes prompt on the way — and opens the next; cancelling at
 * that prompt leaves everything as it was.
 *
 * No key: a menu that prints a shortcut promises that the key works, and no
 * key is bound to it.
 */
export const openProject = defineCommand({
  id: fixedId('command', 'openProject'),
  label: () => 'Open Project…',
  can: () => true,
  run: async (ctx) => {
    const picked = await ctx.services.host.project.browseForProject();
    if (picked !== null) await ctx.services.host.project.launch(picked);
  },
});

/**
 * Closing the window is what closes the project: it runs the same
 * unsaved-changes prompt as the title bar's button, and brings the launcher
 * back.
 */
export const closeProject = defineCommand({
  id: fixedId('command', 'closeProject'),
  label: () => 'Close Project',
  can: () => true,
  run: () => window.close(),
});

export const packageProject = defineCommand({
  id: fixedId('command', 'packageProject'),
  label: () => 'Package…',
  can: () => true,
  run: (ctx) => ctx.services.ui.openDialog(packageDialog),
});

/** Under Edit, where both Unity and Unreal put it. */
export const projectSettings = defineCommand({
  id: fixedId('command', 'projectSettings'),
  label: () => 'Project Settings…',
  can: () => true,
  run: (ctx) => ctx.services.ui.openDialog(settingsDialog(PROJECT_CATEGORY)),
});

/**
 * The same view on this person's own settings, which follow them from one
 * project to the next. `Mod+,` is where every Mac application keeps its
 * settings.
 */
export const studioSettings = defineCommand({
  id: fixedId('command', 'studioSettings'),
  label: () => 'Three Studio Settings…',
  keys: ['Mod+,'],
  can: () => true,
  run: (ctx) => ctx.services.ui.openDialog(settingsDialog(EDITOR_CATEGORY)),
});

export const PROJECT_COMMANDS: readonly Command[] = [
  openProject,
  closeProject,
  packageProject,
  projectSettings,
  studioSettings,
];
