import { ASSET_COMMANDS } from './assetCommands';
import type { Command } from './command';
import { DEVICE_COMMANDS } from './deviceCommands';
import { EDIT_COMMANDS } from './editCommands';
import { EXPORT_COMMANDS } from './exportCommands';
import { MODEL_COMMANDS } from './modelCommands';
import { PLAY_COMMANDS } from './playCommands';
import { PREFAB_COMMANDS } from './prefabCommands';
import { SCENE_FILE_COMMANDS } from './sceneFileCommands';

export { contextFor, contextForAsset, contextForScene, currentContext } from './command';
export type { Command, EditorContext } from './command';

/*
 * Every gesture the editor offers, in one table, and the ids come from it.
 *
 * `CommandId` used to be a union of seven strings written by hand beside a table
 * of seven entries — the same list twice, and a list is what this refactor is
 * removing everywhere else. It is now `keyof typeof COMMANDS`: the key a command
 * is filed under *is* its id, written once, and a gesture cannot be declared
 * under one name and looked up under another.
 *
 * **The families live in their own modules, and the earlier objection to that no
 * longer holds.** This file used to say that a registry filled by an import has
 * one silent failure mode — "a module nobody imports registers nothing, and the
 * command simply goes missing" — and that was right about a registry filled by
 * *side effect*, which is what it was. A table composed by value has no such
 * mode: a family that is not spread below is absent from `CommandId`, and every
 * caller naming one of its ids stops compiling. That is stricter than what
 * guards `core`'s component types — a test checking their activation list
 * against their folders — and `core` can lean on that test only because the
 * folders are a canonical list to check against. Commands have no such list —
 * which is precisely why theirs has to come from the table.
 *
 * **What is not here**, and deliberately. Opening a panel and changing the
 * layout: neither is a gesture on the document and neither has a `can()` to
 * state. Scene Settings… is here all the same, because what it does is editor
 * state — the selection emptied, a request counted — and the Inspector coming
 * forward is `panelFocus`'s reaction to it. And every mutation whose argument is a **value** rather than a target —
 * the name that was typed, the point a drop landed on, the component type picked
 * from a menu — because only the caller that produced the value could dispatch
 * it, so an entry here would be a wrapper around one call site. The line is
 * drawn at the top of `sceneCommands.ts`, where someone looking for it will be.
 */
export const COMMANDS = {
  ...EDIT_COMMANDS,
  ...SCENE_FILE_COMMANDS,
  ...ASSET_COMMANDS,
  ...PREFAB_COMMANDS,
  ...MODEL_COMMANDS,
  ...EXPORT_COMMANDS,
  ...PLAY_COMMANDS,
  ...DEVICE_COMMANDS,
};

export type CommandId = keyof typeof COMMANDS;

/**
 * The command filed under this id.
 *
 * Total, where it used to return `Command | undefined` and leave five callers
 * writing `command?.can(ctx)` against a case the type system had already ruled
 * out: the argument is a `CommandId`, and a `CommandId` is a key of the table by
 * construction.
 */
export function commandById(id: CommandId): Command {
  return COMMANDS[id];
}

/** Whether a text names a command this build has: a key binding read from the author's file, say. */
export function isCommandId(value: string): value is CommandId {
  return Object.hasOwn(COMMANDS, value);
}

/**
 * Every gesture the editor has, in declaration order.
 *
 * The command palette is this list, filtered by `can()` and by what has been
 * typed, and nothing more. `Object.keys` with the cast is here rather than at
 * the call site because this is the one place that knows the table's keys *are*
 * the ids.
 */
export function commandIds(): readonly CommandId[] {
  return Object.keys(COMMANDS) as CommandId[];
}
