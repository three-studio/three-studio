const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

/*
 * An id is text, and its type says whose it is: an entity's, a component's, an
 * asset's or a scene's. A function that takes a `SceneId` refuses an `AssetId`,
 * where plain `string` parameters took any of them and found out at run time,
 * or never.
 *
 * The kind exists in the type alone, so it costs nothing at run time and cannot
 * be read back from the value: an entity's id and an asset's are both twelve
 * letters. It comes from where the value is read. A factory knows what it makes,
 * and code that takes a value from outside — a file, a message, three's
 * `userData`, the user's script — knows which field it is reading, and checks it
 * there. The check verifies the form, which is all a value can show: text that
 * is not empty. An empty slot is `null`, never `''`.
 *
 * This file is the only place an id is made or checked. A cast would claim the
 * kind with no check, and a second check written elsewhere would soon disagree
 * with this one about the form; the ratchet test refuses a type predicate over
 * an id type anywhere else.
 */
declare const idKind: unique symbol;

export type Id<Kind extends string> = string & { readonly [idKind]: Kind };

export type EntityId = Id<'entity'>;
export type ComponentId = Id<'component'>;
export type AssetId = Id<'asset'>;
export type SceneId = Id<'scene'>;
/**
 * An importer's: the format it reads, stable across versions, which the layers
 * that cannot live in `core` key their half of the format by. The built-ins name
 * themselves with `fixedId('importer', …)`; a staged import names its importer
 * to the window, and the window's reply is checked (`isImporterId`).
 */
export type ImporterId = Id<'importer'>;
/**
 * A world subsystem's: what simulates in Play, a registry entry like a system or
 * a behaviour. The built-ins name themselves with `fixedId('subsystem', …)`, and
 * a module's does the same; no file or message carries one, so there is no check.
 */
export type SubsystemId = Id<'subsystem'>;
/**
 * A drawing's: what draws beside the component systems, in every world. Named
 * with `fixedId('drawing', …)`, as a subsystem is; no file or message carries
 * one, so there is no check.
 */
export type DrawingId = Id<'drawing'>;
/**
 * A starter's: what a core part puts in a project's first scene. Named with
 * `fixedId('starter', …)`, as a subsystem is; no file or message carries one,
 * so there is no check.
 */
export type StarterId = Id<'starter'>;
/**
 * A contribution's to scripts: what a feature gives every script, `this.body`
 * physics', `this.audio` audio's. Named with `fixedId('scriptMembers', …)`, as
 * a subsystem is; no file or message carries one, so there is no check.
 */
export type ScriptMembersId = Id<'scriptMembers'>;
/**
 * An editor command's: what a menu row, a toolbar button, a key and the palette
 * name a gesture by. Open, as a component type's is: the kernel's are written
 * with `fixedId('command', …)` under their plain names (`undo`), a module's
 * prefixed by its id (`particles.burst`). The key bindings file names them, so
 * there is a check (`isCommandId`).
 */
export type CommandId = Id<'command'>;
/**
 * A menu's: one of the bar's, a submenu, a context menu. What a menu section
 * names to be shown in it. Named with `fixedId('menu', …)`, a module's prefixed
 * by its id; no file or message carries one, so there is no check.
 */
export type MenuId = Id<'menu'>;
/** A menu section's: the unit a module adds to a menu. Named and unchecked as a menu's is. */
export type MenuSectionId = Id<'menuSection'>;
/** A toolbar item's: a command's button or a control of its own, placed in one of the editor's bars. Unchecked, as a menu's is. */
export type ToolbarItemId = Id<'toolbarItem'>;
/**
 * An editor panel's: what the Window menu toggles and a saved layout names.
 * The kernel's keep the names every layout already holds (`viewport`), a
 * module's are prefixed by its id. A layout file names them, so there is a
 * check (`isPanelId`).
 */
export type PanelId = Id<'panel'>;
/**
 * A viewport tool's: what the edit view's pointer is handed to. The kernel's
 * keep the gizmo's names (`translate`), a module's are prefixed by its id; no
 * file or message carries one, so there is no check.
 */
export type ViewportToolId = Id<'viewportTool'>;
/**
 * A world overlay's: what the editor lays over the running game. Prefixed by
 * its module's id; no file or message carries one, so there is no check.
 */
export type WorldOverlayId = Id<'worldOverlay'>;
/**
 * A Hierarchy decoration's: what marks a row — a prefab's tint, a broken
 * reference. The kernel's under plain names, a module's prefixed by its id; no
 * file or message carries one, so there is no check.
 */
export type HierarchyDecorationId = Id<'hierarchyDecoration'>;
/** A Hierarchy row button's: the eye, the trash, a module's lock. Unchecked, as a decoration's is. */
export type RowButtonId = Id<'rowButton'>;
/**
 * A window service's: what a module makes once for each editor window, beside
 * the kernel's services. Reached by its definition, never by this, and no file
 * or message carries one, so there is no check.
 */
export type WindowServiceId = Id<'windowService'>;
/**
 * A setting's: its owner's namespace and its name, dotted (`rendering.shadows`,
 * a module's `particles.budget`). What `project.json` and `settings.json` key
 * their overrides by, so there is a check (`isSettingId`). A setting whose
 * meaning changes takes a new id, so a file's old value is never read as the
 * new one.
 */
export type SettingId = Id<'setting'>;
/** A settings category's: the page a setting is shown on. Named and unchecked, as a menu's is. */
export type SettingsCategoryId = Id<'settingsCategory'>;
/**
 * A contributed channel's or event's, between a window and the desktop app's
 * main process: dotted and prefixed by its owner (`scripting.build`), as a
 * command's is. No file carries one, and the main answers those it registered
 * and no other, so there is no check.
 */
export type ChannelId = Id<'channel'>;

/**
 * Short, collision-resistant text. Uses `crypto.getRandomValues`, available in
 * both the renderer and Node 24.
 *
 * Plain text, for the ids nothing branded needs: a device, a request, a
 * collision layer. An entity, a component, an asset or a scene takes its id
 * from its own factory.
 */
export function createId(size = 12): string {
  let out = '';
  for (const byte of crypto.getRandomValues(new Uint8Array(size))) {
    out += ALPHABET.charAt(byte % ALPHABET.length);
  }
  return out;
}

/** The form of an id of any kind: text that is not empty. */
function isIdOf<Kind extends string>(value: unknown): value is Id<Kind> {
  return typeof value === 'string' && value !== '';
}

/**
 * A new id, narrowed by the check rather than claimed. Twelve letters and
 * digits always pass, so the throw cannot be reached: it is what keeps the
 * result honest if `createId` ever made something else.
 */
function made<Kind extends string>(): Id<Kind> {
  const text = createId();
  if (!isIdOf<Kind>(text)) throw new Error(`createId made "${text}", which is not an id`);
  return text;
}

export function createEntityId(): EntityId {
  return made<'entity'>();
}

export function createComponentId(): ComponentId {
  return made<'component'>();
}

export function createAssetId(): AssetId {
  return made<'asset'>();
}

export function createSceneId(): SceneId {
  return made<'scene'>();
}

/*
 * The checks, for a value taken from outside: a file, a message, a URL, a
 * `userData`, the user's script. The kind is the caller's to know.
 */

export function isEntityId(value: unknown): value is EntityId {
  return isIdOf<'entity'>(value);
}

export function isComponentId(value: unknown): value is ComponentId {
  return isIdOf<'component'>(value);
}

export function isAssetId(value: unknown): value is AssetId {
  return isIdOf<'asset'>(value);
}

export function isSceneId(value: unknown): value is SceneId {
  return isIdOf<'scene'>(value);
}

export function isImporterId(value: unknown): value is ImporterId {
  return isIdOf<'importer'>(value);
}

export function isCommandId(value: unknown): value is CommandId {
  return isIdOf<'command'>(value);
}

export function isPanelId(value: unknown): value is PanelId {
  return isIdOf<'panel'>(value);
}

export function isSettingId(value: unknown): value is SettingId {
  return isIdOf<'setting'>(value);
}

/**
 * An asset kind read from a sidecar. A kind this build defines is named by its
 * literal (`'texture'`, a module's `'probe.note'`); this is what lets a kind
 * read from a file be asked of the registry, and kept when it does not know it.
 */
export function isAssetKindId(value: unknown): value is Id<'assetKind'> {
  return isIdOf<'assetKind'>(value);
}

/**
 * A component type's id read from outside: the key of a table in a file. The
 * types this build defines are named by their literals and need no check; this
 * is what lets a key be asked of the registry, and kept when the registry does
 * not know it.
 */
export function isComponentTypeId(value: unknown): value is Id<'componentType'> {
  return isIdOf<'componentType'>(value);
}

/**
 * An id written as a constant: `fixedId('entity', 'cube')`.
 *
 * It takes a literal and nothing else. The parameter is `never` for a `string`,
 * so a text computed at run time cannot go through here, and `fixedId` cannot
 * become the cast it replaces: such a text comes from a factory, or through a
 * check. Throws on `''`, which is no id.
 */
export function fixedId<Kind extends string, Text extends string>(
  kind: Kind,
  text: Text & (string extends Text ? never : unknown),
): Id<Kind> {
  if (!isIdOf<Kind>(text)) throw new Error(`A fixed ${kind} id cannot be empty`);
  return text;
}

/**
 * A JSON record keyed by ids, as a Map: each key goes through the check of the
 * kind it holds, and a key that fails it is dropped.
 *
 * A record is a JSON shape — a file, a message, a component's data — and its
 * keys are text again the moment `Object.keys` reads them. In memory a
 * collection whose keys are read back as ids is a Map, so that the key keeps
 * its type, and this is the one way a record becomes one.
 */
export function idMapOf<I extends string, V>(
  record: Readonly<Record<string, V>>,
  isId: (key: string) => key is I,
): Map<I, V> {
  const map = new Map<I, V>();
  for (const [key, value] of Object.entries(record)) {
    if (isId(key)) map.set(key, value);
  }
  return map;
}
