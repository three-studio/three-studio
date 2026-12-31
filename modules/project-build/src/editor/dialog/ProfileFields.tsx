import { BUILD_LAYOUT, type SceneEntry, type SceneId } from '@three-studio/core';
import { basePathProblem, normalizeBasePath, type BuildProfile, type BuildTargetId } from '@three-studio/project-build/core';
import { Field, tooltip } from '@three-studio/ui';
import { ProfileScenes } from './ProfileScenes';

/** Whether a `<select>`'s value names a target this dialog offers: the DOM hands back text. */
function isTarget(value: string): value is BuildTargetId {
  return Object.hasOwn(TARGETS, value);
}

const TARGETS: Record<BuildTargetId, { label: string; description: string }> = {
  web: {
    label: 'Web',
    description: 'A folder of static files. Serve it from anywhere; no runtime is needed.',
  },
};

const INPUT =
  'w-full rounded-xs border border-line-soft bg-surface-0 px-2 py-1 text-2xs text-ink outline-none focus:border-accent';

/** What a profile saves, field by field: each change is handed up, and nothing is written from here. */
export function ProfileFields({
  profile,
  projectName,
  known,
  startScene,
  persistent,
  onChange,
}: {
  readonly profile: BuildProfile;
  readonly projectName: string;
  readonly known: readonly SceneEntry[];
  readonly startScene: SceneId;
  readonly persistent: readonly SceneId[];
  onChange(changes: Partial<BuildProfile>): void;
}) {
  // Read from the raw field rather than the normalized one, so the message
  // appears while the offending character is being typed rather than on blur.
  const baseProblem = basePathProblem(profile.basePath);
  const base = normalizeBasePath(profile.basePath);
  return (
    <>
      <Field label="Profile name">
        <input
          value={profile.name}
          onChange={(event) => onChange({ name: event.target.value })}
          className={INPUT}
        />
      </Field>

      <Field label="Target" hint={TARGETS[profile.target].description}>
        <select
          value={profile.target}
          onChange={(event) => {
            const target = event.target.value;
            if (isTarget(target)) onChange({ target });
          }}
          className={INPUT}
        >
          {Object.entries(TARGETS).map(([id, target]) => (
            <option key={id} value={id}>
              {target.label}
            </option>
          ))}
        </select>
      </Field>

      <Field label="Title" hint="Shown in the browser tab and on the loading screen. Empty is the project’s name.">
        <input
          value={profile.title}
          placeholder={projectName}
          onChange={(event) => onChange({ title: event.target.value })}
          className={INPUT}
        />
      </Field>

      <Field
        label="Base URL"
        hint="Where this build will be served from. Empty keeps every URL relative to the page, which works at any address ending in a slash. Otherwise “/” for a site root, “/games/demo/” for a subdirectory, or a full origin such as “http://localhost:8080/” — which then has to send CORS headers."
      >
        <input
          value={profile.basePath}
          placeholder="relative to the page"
          // The raw value, not the normalized one: normalizing on every
          // keystroke appends a slash to “/g” and puts the caret behind it,
          // so “/games/” could not be typed. Blur is late enough.
          onChange={(event) => onChange({ basePath: event.target.value })}
          onBlur={(event) => onChange({ basePath: normalizeBasePath(event.target.value) })}
          className={INPUT}
        />
        {baseProblem ? (
          <p className="mt-1 text-2xs text-error">{baseProblem}</p>
        ) : (
          // The resolved example, so a missing trailing slash is visible
          // here rather than as a folder of 404s after the build.
          <p
            className="mt-1 truncate text-2xs text-ink-dim"
            {...tooltip(`${base}${BUILD_LAYOUT.game}/…`)}
          >
            {base === '' ? 'Resolved against the page address.' : `→ ${base}${BUILD_LAYOUT.game}/…`}
          </p>
        )}
      </Field>

      <hr className="my-4 border-line" />

      <Field
        label="Scenes"
        hint="The game starts on the project’s start scene when it is ticked, else on the first one; the rest ship beside it for a script to load. Persistent scenes ship with every profile."
      >
        <ProfileScenes
            known={known}
            startScene={startScene}
            ticked={profile.scenes.length > 0 ? profile.scenes : [startScene]}
            persistent={persistent}
            onChange={(scenes) => onChange({ scenes })}
          />
      </Field>

      <Field
        label="Include every asset"
        hint="Ships the whole project rather than what the scenes reach. Needed when a script loads an asset from its code; an asset picked in a script’s properties ships on its own."
      >
        <input
          type="checkbox"
          checked={profile.includeAllAssets}
          onChange={(event) => onChange({ includeAllAssets: event.target.checked })}
        />
      </Field>
    </>
  );
}
