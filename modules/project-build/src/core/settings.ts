import {
  PROJECT_CATEGORY,
  checked,
  checks,
  defineSetting,
  fixedId,
  missingScene,
  type FieldValue,
  type SchemaField,
  type Setting,
} from '@three-studio/core';
import { basePathProblem } from './basePath';

/**
 * A named, saved set of build options — Unity's Build Profiles rather than a
 * dialog filled in from scratch each time. Kept in the project so that what a
 * build contains is reviewable in a diff and identical on another machine.
 *
 * - `id`: what `project-build.activeProfile` and this computer's output folders name.
 * - `target`: what the build is produced for. One today; an enum rather than a
 *   boolean because both engines make the target the axis everything else
 *   hangs off — Unity switches an active platform, Unreal cooks per target.
 * - `scenes`: scene ids to ship, the first the entry point, as in Unity's
 *   Scenes In Build. Empty means "the start scene only".
 * - `includeAllAssets`: every asset rather than what the scenes reach —
 *   Unreal's "cook everything", for scripts that load assets by id.
 * - `title`: the produced page's title; empty means the project's name, which
 *   a default could not say, as no project is known here.
 * - `basePath`: where the build will be served from, `''` for "relative to the
 *   page" — written into a `<base href>`, so it moves every URL of the page at
 *   once (`normalizeBasePath`).
 *
 * Where a build goes is not part of it: an output folder is a path on one
 * computer, carried by every copy of a shared project and naming a folder that
 * is not there, or someone else's, anywhere else. The editor keeps it in its
 * own data, by project and by profile.
 */
const buildProfileField = {
  type: 'object',
  label: 'Profile',
  fields: {
    id: { type: 'string', label: 'Id', default: '' },
    name: { type: 'string', label: 'Name', default: '' },
    target: { type: 'enum', label: 'Target', default: 'web', options: [{ value: 'web', label: 'Web' }] },
    scenes: { type: 'list', label: 'Scenes', item: { type: 'custom', label: 'Scene', default: null, decode: checked(checks.sceneId) }, default: [] },
    includeAllAssets: { type: 'boolean', label: 'Include all assets', default: false },
    title: { type: 'string', label: 'Title', default: '' },
    basePath: { type: 'string', label: 'Base URL', default: '' },
  },
} as const satisfies SchemaField;

export type BuildProfile = FieldValue<typeof buildProfileField>;
export type BuildTargetId = BuildProfile['target'];

const DEFAULT_BUILD_PROFILE_ID = 'web';

/** Why a table of profiles cannot be kept, or `null`: one at least, each id once and never empty, each base usable. */
function buildProfilesProblem(profiles: readonly BuildProfile[]): string | null {
  if (profiles.length === 0) return 'expected at least one profile, found none';
  const ids = new Set<string>();
  for (const profile of profiles) {
    if (profile.id === '') return 'a profile\'s id is empty';
    if (ids.has(profile.id)) return `"${profile.id}" is the id of two profiles`;
    ids.add(profile.id);
    const base = basePathProblem(profile.basePath);
    if (base !== null) return `"${profile.name}": ${base}`;
  }
  return null;
}

/**
 * What to say of a profile's id that names none, and nothing of one that does.
 *
 * With those there are: an id is the author's own text, and the list is what
 * tells a mistyped one from a profile deleted in another window, which an
 * active profile can go on naming.
 */
export function missingProfile(profiles: readonly BuildProfile[], id: string): readonly string[] {
  if (profiles.some((profile) => profile.id === id)) return [];
  const known = profiles.map((each) => `${each.id} ("${each.name}")`).join(', ');
  return [`No build profile "${id}". This project has ${known}.`];
}

/** The project's build profiles, edited and built in File ▸ Build…: no row of Project Settings. */
export const buildProfiles = defineSetting({
  id: fixedId('setting', 'project-build.profiles'),
  scope: 'project',
  category: PROJECT_CATEGORY,
  field: {
    type: 'list',
    label: 'Build profiles',
    shown: false,
    item: buildProfileField,
    default: [
      { id: DEFAULT_BUILD_PROFILE_ID, name: 'Web', target: 'web', scenes: [], includeAllAssets: false, title: '', basePath: '' },
    ],
  },
  problem: buildProfilesProblem,
  missing: (profiles, { scenes }) =>
    profiles.flatMap(({ name, scenes: shipped }) => shipped.flatMap((id) => missingScene(scenes, id, `in the build profile "${name}"`))),
});

/** The profile that dialog opens on and a build runs. */
export const buildActiveProfile = defineSetting({
  id: fixedId('setting', 'project-build.activeProfile'),
  scope: 'project',
  category: PROJECT_CATEGORY,
  field: { type: 'string', label: 'Active profile', shown: false, default: DEFAULT_BUILD_PROFILE_ID },
  missing: (id, { read }) => missingProfile(read(buildProfiles), id),
});

/** The settings the module registers, in the order the project's page would show them. */
export const BUILD_SETTINGS: readonly Setting<unknown>[] = [buildProfiles, buildActiveProfile];
