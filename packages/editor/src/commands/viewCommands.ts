import { fixedId } from '@three-studio/core';
import { defineCommand, type Command } from './command';

/*
 * The gestures on the window's view of the work rather than on the work: its
 * layouts. Nothing here writes a document.
 */

/**
 * The built-in arrangement.
 *
 * Not a stored template: it is rebuilt from code, so it keeps working when
 * panels are added or renamed in a later version, which a saved copy of an old
 * arrangement would not.
 */
export const resetLayout = defineCommand({
  id: fixedId('command', 'resetLayout'),
  label: () => 'Default Layout',
  can: () => true,
  run: (ctx) => ctx.services.layout.resetToDefault(),
});

/** The arrangement in use, under a name; a name already taken is replaced, which is what reusing a name means. */
export const saveLayout = defineCommand({
  id: fixedId('command', 'saveLayout'),
  label: () => 'Save Current Layout…',
  can: () => true,
  run: async (ctx) => {
    const { layout, dialogs } = ctx.services;
    const current = layout.captureLayout();
    if (!current) return;

    const name = await dialogs.askForText({
      title: 'Save Layout',
      label: 'Name',
      defaultValue: 'My Layout',
      confirmLabel: 'Save',
      validate: (value) =>
        value.trim().toLowerCase() === 'default'
          ? '"Default" is the built-in layout — pick another name.'
          : null,
    });
    if (name !== null) layout.saveTemplate(name, current);
  },
});

export const VIEW_COMMANDS: readonly Command[] = [
  resetLayout,
  saveLayout,
];
