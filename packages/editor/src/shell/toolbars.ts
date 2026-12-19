import type { Command, EditorContext } from '../commands/command';
import type { EditorRegistries, ToolbarItem, ToolbarPlace } from '../registries';

/** A place's items, by order; two with one order keep the order they registered in. */
export function toolbarItems(registries: EditorRegistries, place: ToolbarPlace): readonly ToolbarItem[] {
  return registries.toolbar
    .values()
    .filter((item) => item.place === place)
    .sort((a, b) => a.order - b.order);
}

/**
 * Everything a command's button shows that can change — its label, its verdict,
 * whether it waits for Stop, its state — as one string.
 *
 * What `CommandButton` renders on. A button follows every store of the window,
 * since a command may read any of them, and a gizmo drag writes the documents
 * each frame: compared as a primitive, a change that moves none of its answers
 * renders nothing, where a fresh object would render every button every frame.
 */
export function commandSnapshot(command: Command, ctx: EditorContext): string {
  return [command.label(ctx), command.can(ctx), command.waitsForStop(ctx), command.checked?.(ctx) ?? false].join('\n');
}
