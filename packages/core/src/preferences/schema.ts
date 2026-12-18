import {
  checked,
  checks,
  listDecoder,
  nullable,
  RecordReader,
  recordDecoder,
  type Check,
  type DecodePath,
  type Decoded,
} from '../decoded';

export const LAYOUT_PREFERENCES_VERSION = 1;

/**
 * A dock arrangement, as the editor serialises it.
 *
 * Opaque on purpose: the shape belongs to the dock library, and `@three-studio/core`
 * has no business depending on the editor's UI toolkit just to carry it to
 * disk.
 */
export type SerializedLayout = unknown;

/** A layout the user saved under a name. */
export interface LayoutTemplateRecord {
  id: string;
  name: string;
  layout: SerializedLayout;
  savedAt: number;
}

/**
 * Window layout preferences, stored per user rather than per project.
 *
 * These live in the app's data directory next to the recent projects list, not
 * in the renderer's localStorage: they are application preferences, they should
 * survive clearing browsing data, and a user should be able to find and copy
 * them between machines.
 */
export interface LayoutPreferences {
  version: number;
  /** The arrangement in use, restored on the next launch. */
  working: SerializedLayout | null;
  templates: LayoutTemplateRecord[];
}

export function emptyLayoutPreferences(): LayoutPreferences {
  return { version: LAYOUT_PREFERENCES_VERSION, working: null, templates: [] };
}

export const SHORTCUT_PREFERENCES_VERSION = 1;

/**
 * Key bindings the author changed, laid over the product's defaults.
 *
 * Keyed by **binding**, not by command, and that is what lets one command carry
 * several keys — redo answers to both `Mod+Shift+Z` and `Mod+Y`, and a table the
 * other way round would have to make a list of it. A `null` value silences a
 * default without putting anything in its place, which is the only way to free
 * a key that would otherwise still be taken.
 *
 * The command is a `string` here for the same reason `SerializedLayout` is
 * `unknown`: which gestures exist is the editor's business, and `core` carries
 * this to disk without needing to know. The editor drops a binding naming a
 * command it does not have — a file written by a newer build, or by hand.
 */
export interface ShortcutPreferences {
  version: number;
  bindings: Record<string, string | null>;
}

export function emptyShortcutPreferences(): ShortcutPreferences {
  return { version: SHORTCUT_PREFERENCES_VERSION, bindings: {} };
}

// ------------------------------------------------------------- what crosses to a window

/** Whatever dockview wrote: kept as found, since only dockview reads it. */
const dockviewBlob: Check<SerializedLayout> = {
  expected: 'a layout',
  is: (value): value is SerializedLayout => value !== undefined,
  standIn: null,
};

function decodeTemplate(value: unknown, path: DecodePath): Decoded<LayoutTemplateRecord> {
  const template = new RecordReader(value, path);
  return template.done({
    id: template.read('id', checks.string),
    name: template.read('name', checks.string),
    layout: template.read('layout', dockviewBlob),
    savedAt: template.read('savedAt', checks.number),
  });
}

const decodeTemplates = listDecoder(decodeTemplate);

/** The panel layouts, as the host read them and as a window saves them: the dockview blobs kept as found. */
export function decodeLayoutPreferences(value: unknown, path: DecodePath = []): Decoded<LayoutPreferences> {
  const preferences = new RecordReader(value, path);
  return preferences.done({
    version: preferences.read('version', checks.number),
    working: preferences.read('working', dockviewBlob),
    templates: preferences.decode('templates', decodeTemplates) ?? [],
  });
}

const decodeBindings = recordDecoder(checks.string, checked(nullable(checks.string)));

/** The shortcuts rebound, by command: a key, or `null` for one unbound. */
export function decodeShortcutPreferences(value: unknown, path: DecodePath = []): Decoded<ShortcutPreferences> {
  const preferences = new RecordReader(value, path);
  return preferences.done({
    version: preferences.read('version', checks.number),
    bindings: preferences.decode('bindings', decodeBindings) ?? {},
  });
}
