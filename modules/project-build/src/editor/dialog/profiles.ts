import type { SceneId } from '@three-studio/core';
import { basePathProblem, buildProfiles, type BuildProfile } from '@three-studio/project-build/core';

/* What the dialog holds and does to it, with no window: nothing is written before Save or Build. */

/** The project's profiles as the dialog has them, and the one it shows, which a save makes the active one. */
export interface ProfilesDraft {
  readonly profiles: readonly BuildProfile[];
  readonly activeId: string;
}

/** The profile shown, or `undefined` when the project's active one is of an id it does not have. */
export function shownProfile({ profiles, activeId }: ProfilesDraft): BuildProfile | undefined {
  return profiles.find(({ id }) => id === activeId);
}

export function changed(draft: ProfilesDraft, changes: Partial<BuildProfile>): ProfilesDraft {
  return { ...draft, profiles: draft.profiles.map((profile) => (profile.id === draft.activeId ? { ...profile, ...changes } : profile)) };
}

/**
 * The profile shown copied after the others, and shown.
 *
 * Under the first number that is free: counting the profiles gave a copy made
 * after a deletion the id of one still there, and the table was then refused.
 * A number a folder is remembered under is not free either. That folder is a
 * deleted profile's, and the copy's first build would have replaced its build.
 *
 * @param folders The output folders this computer remembers, by profile id.
 */
export function duplicated(draft: ProfilesDraft, folders: Readonly<Record<string, string>>): ProfilesDraft {
  const profile = shownProfile(draft);
  if (profile === undefined) return draft;
  const taken = new Set([...draft.profiles.map(({ id }) => id), ...Object.keys(folders)]);
  let number = 1;
  while (taken.has(`${profile.id}-copy-${number}`)) number += 1;
  const id = `${profile.id}-copy-${number}`;
  return { profiles: [...draft.profiles, { ...profile, id, name: `${profile.name} copy` }], activeId: id };
}

/** Without the profile shown, the first of the others in its place. The last one stays: a project with none could not build. */
export function removed(draft: ProfilesDraft): ProfilesDraft {
  const profiles = draft.profiles.filter(({ id }) => id !== draft.activeId);
  const [next] = profiles;
  return next === undefined ? draft : { profiles, activeId: next.id };
}

/**
 * The scenes a profile ships once `scene` is ticked, or no longer is: the first is the one its game starts on.
 *
 * The project's start scene while it is ticked, as Play and a device start
 * there. In the list's order alone, one ticked beside it that came before it
 * by name became the game's start, and nothing said so. The rest keep the
 * list's order, so that what was ticked first never decides.
 */
export function shippedOnce(
  scene: SceneId,
  isTicked: boolean,
  { known, ticked, startScene }: { readonly known: readonly SceneId[]; readonly ticked: readonly SceneId[]; readonly startScene: SceneId },
): SceneId[] {
  const shipped = known.filter((id) => (id === scene ? isTicked : ticked.includes(id)));
  return [...shipped.filter((id) => id === startScene), ...shipped.filter((id) => id !== startScene)];
}

/**
 * Why these cannot be saved, or `null`: the base in view first, then the
 * table's own rules, as the main process will hold the write to them.
 */
export function refusalOf(draft: ProfilesDraft): string | null {
  return basePathProblem(shownProfile(draft)?.basePath ?? '') ?? buildProfiles.problem([...draft.profiles]);
}
