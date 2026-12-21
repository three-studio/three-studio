import { fixedId, type CommandId } from '@three-studio/core';
import { physicsDebugOverlay } from '../viewport/PhysicsDebug';
import type { WorldOverlay } from '../viewport/worldOverlays';
import { defineCommand, type Command } from './command';

/*
 * The gestures on the window's view of the work rather than on the work: its
 * layouts, and what the edit view and the game's view draw. Nothing here writes
 * a document.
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

/*
 * The view's toggles, in the words their buttons have always had, each on while
 * its state is: a toolbar lights its button, the palette marks it.
 */

export const toggleSnap = defineCommand({
  id: fixedId('command', 'toggleSnap'),
  label: () => 'Snap to grid',
  can: () => true,
  checked: (ctx) => ctx.services.viewport.store.getState().snapEnabled,
  run: (ctx) => ctx.services.viewport.toggleSnap(),
});

export const toggleGizmos = defineCommand({
  id: fixedId('command', 'toggleGizmos'),
  label: () => 'Gizmos',
  can: () => true,
  checked: (ctx) => ctx.services.viewport.store.getState().showGizmos,
  run: (ctx) => ctx.services.viewport.toggleGizmos(),
});

export const toggleGrid = defineCommand({
  id: fixedId('command', 'toggleGrid'),
  label: () => 'Grid',
  can: () => true,
  checked: (ctx) => ctx.services.viewport.store.getState().showGrid,
  run: (ctx) => ctx.services.viewport.toggleGrid(),
});

/**
 * Unreal's Realtime, Unity's Always Refresh. Off by default so a moving surface
 * is never mistaken for a running game — see `viewport/timescale`.
 */
export const toggleAnimated = defineCommand({
  id: fixedId('command', 'toggleAnimated'),
  label: () => 'Animate in viewport',
  can: () => true,
  checked: (ctx) => ctx.services.viewport.store.getState().animated,
  run: (ctx) => ctx.services.viewport.toggleAnimated(),
});

export const toggleStats = defineCommand({
  id: fixedId('command', 'toggleStats'),
  label: () => 'Stats',
  can: () => true,
  checked: (ctx) => ctx.services.viewport.store.getState().showStats,
  run: (ctx) => ctx.services.viewport.toggleStats(),
});

/**
 * The command that shows a world overlay over the game, or hides it: checked
 * while it is shown, always able. Made from the overlay, so a module's toggle
 * is one call, and its state is the viewport's shown set, never a field of its
 * own. Full screen keeps it as it was left.
 */
export function overlayToggle(overlay: WorldOverlay, spec: { readonly id: CommandId; readonly label: string }): Command {
  return defineCommand({
    id: spec.id,
    label: () => spec.label,
    can: () => true,
    checked: (ctx) => ctx.services.viewport.store.getState().overlays.has(overlay.id),
    run: (ctx) => ctx.services.viewport.toggleOverlay(overlay.id),
  });
}

/** Rapier's debug view over the running game. */
export const togglePhysicsDebug = overlayToggle(physicsDebugOverlay, {
  id: fixedId('command', 'togglePhysicsDebug'),
  label: 'Physics',
});

export const VIEW_COMMANDS: readonly Command[] = [
  resetLayout,
  saveLayout,
  toggleSnap,
  toggleGizmos,
  toggleGrid,
  toggleAnimated,
  toggleStats,
  togglePhysicsDebug,
];
