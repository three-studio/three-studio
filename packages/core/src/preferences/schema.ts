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
import { decodeProjectSummary, type ProjectSummary } from '../project/schema';
import { decodeSettingsJson, type SettingsJson } from '../settings/values';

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
 * them between machines. The file's version is the main process's to stamp and
 * check, as for each file it keeps there.
 */
export interface LayoutPreferences {
  /** The arrangement in use, restored on the next launch. */
  working: SerializedLayout | null;
  templates: LayoutTemplateRecord[];
}

export function emptyLayoutPreferences(): LayoutPreferences {
  return { working: null, templates: [] };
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

// ------------------------------------------------------------- the main process's other files

/*
 * Each read where the main process reads its file, past the version it
 * stamps: a content one of these refuses is not read at all — the person's
 * defaults stand, and the main says so once.
 */

/** The launcher's list, most recent first. */
export interface RecentProjects {
  projects: ProjectSummary[];
}

const decodeSummaries = listDecoder(decodeProjectSummary);

export function decodeRecentProjects(value: unknown, path: DecodePath = []): Decoded<RecentProjects> {
  const recents = new RecordReader(value, path);
  return recents.done({ projects: recents.decode('projects', decodeSummaries) ?? [] });
}

/**
 * The folder each build profile of each project last exported to, on this
 * computer: by project path, since a project has no id, then by profile id.
 */
export interface OutputFolders {
  projects: Record<string, Record<string, string>>;
}

const decodeProjectFolders = recordDecoder(checks.string, recordDecoder(checks.string, checked(checks.string)));

export function decodeOutputFolders(value: unknown, path: DecodePath = []): Decoded<OutputFolders> {
  const folders = new RecordReader(value, path);
  return folders.done({ projects: folders.decode('projects', decodeProjectFolders) ?? {} });
}

/**
 * Three Studio's own settings: the overrides by id, each read by its
 * registered application setting where the registries are.
 */
export interface AppSettingsFile {
  settings: SettingsJson;
}

export function decodeAppSettingsFile(value: unknown, path: DecodePath = []): Decoded<AppSettingsFile> {
  const file = new RecordReader(value, path);
  return file.done({ settings: file.decode('settings', decodeSettingsJson) ?? {} });
}
