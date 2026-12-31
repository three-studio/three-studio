import { BUILD_LAYOUT, scenesPersistent, type SceneEntry, type SceneId, type Setting } from '@three-studio/core';
import { saveSettings, useServices, type EditorDialog } from '@three-studio/editor';
import { callHost } from '@three-studio/host-api';
import {
  basePathProblem,
  buildActiveProfile,
  buildProfiles,
  normalizeBasePath,
  type BuildProfile,
  type BuildTargetId,
} from '@three-studio/project-build/core';
import { BUILD_CHANNELS } from '@three-studio/project-build/host-api';
import { Field, Modal, tooltip, type ModalSection } from '@three-studio/ui';
import { Copy, FolderOpen, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useStore } from 'zustand';

/**
 * Configures and starts a build.
 *
 * Profiles down the left and the selected one on the right, as Unity's Build
 * Profiles window does — and for the same reason: what a build contains is a
 * saved, named thing that lives with the project, not a form filled in from
 * scratch each time and forgotten.
 *
 * One target exists. It is presented as a choice anyway, because the shape of
 * the dialog is what makes a second one cheap, and because a picker that
 * appears the day a target lands is a redesign rather than an addition.
 */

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

/**
 * Which names in the folder are the build's, said where the folder is chosen.
 *
 * The export keeps exactly these in step with the project — what it no longer
 * ships is taken back from them — and never reads, writes or lists anything
 * else there. A repository's `.git`, a README or a CNAME beside a build is the
 * author's, and an author who knows which names are not is an author who does
 * not keep their own files inside them.
 */
const OUTPUT_FOLDER_HINT =
  `The build is ${BUILD_LAYOUT.page}, ${BUILD_LAYOUT.icon}, ${BUILD_LAYOUT.files}, ` +
  `${BUILD_LAYOUT.player}/ and ${BUILD_LAYOUT.game}/, kept in step with the project on every ` +
  'export. Everything else in the folder is yours and is left as it is.';

const INPUT =
  'w-full rounded-xs border border-line-soft bg-surface-0 px-2 py-1 text-2xs text-ink outline-none focus:border-accent';

/** The dialog, whose *Build* saves what it shows, then runs `build`: the command's own, which reads the files. */
export function buildDialog(build: () => void): EditorDialog {
  return { id: 'project-build', component: ({ onClose }) => <BuildDialog onClose={onClose} onBuild={build} /> };
}

function BuildDialog({ onClose, onBuild }: { readonly onClose: () => void; readonly onBuild: () => void }) {
  const services = useServices();
  const project = useStore(services.project.store, (s) => s.project);
  // Only the ones a profile can actually name; a file whose id another file
  // claimed first would ship that other file. See `SceneEntry.shadowedBy`.
  const known = useStore(services.project.store, (s) => s.scenes).filter((scene) => scene.shadowedBy === null);
  const [draft, setDraft] = useState<BuildProfile[]>(() => services.settings.get(buildProfiles));
  // Shipped with every profile, ticked or not: the export adds them.
  const persistent = services.settings.get(scenesPersistent);
  const [activeId, setActiveId] = useState(() => services.settings.get(buildActiveProfile));
  const [busy, setBusy] = useState(false);
  // This computer's, by profile id, asked of the main process: they are not in
  // the project, so `draft` does not hold them. See `BuildProfile`.
  const [outputDirs, setOutputDirs] = useState<Readonly<Record<string, string>>>({});

  useEffect(() => {
    void callHost(services.host, BUILD_CHANNELS.folders).then(setOutputDirs);
  }, [services]);

  if (!project) return null;

  const profile = draft.find((candidate) => candidate.id === activeId);
  const outputDir = outputDirs[activeId] ?? null;
  const sections: readonly ModalSection[] = draft.map(({ id, name }) => ({ id, label: name || id, group: 'Profiles' }));
  // The table's rules — ids unique, every base usable — as the main process
  // will hold the write to them.
  const problem = buildProfiles.problem(draft);

  const patch = (changes: Partial<BuildProfile>) => {
    setDraft(draft.map((candidate) => (candidate.id === activeId ? { ...candidate, ...changes } : candidate)));
  };

  // The profiles and the one chosen, written together: the export runs the
  // active one, as the file says.
  const persist = (): Promise<void> =>
    saveSettings(services, new Map<Setting<unknown>, unknown>([[buildProfiles, draft], [buildActiveProfile, activeId]]));

  const save = () => {
    setBusy(true);
    void persist()
      .then(() => {
        services.notifications.push({ kind: 'success', title: 'Build profile saved' });
        onClose();
      })
      .catch((cause: unknown) => {
        services.notifications.push({
          kind: 'error',
          title: 'Could not save the profile',
          description: cause instanceof Error ? cause.message : String(cause),
        });
      })
      .finally(() => setBusy(false));
  };

  const build = () => {
    setBusy(true);
    // Saved first: a build must be reproducible from what is on disk, not from
    // what happened to be typed into a dialog that is about to close.
    void persist()
      .then(() => {
        onClose();
        onBuild();
      })
      .catch((cause: unknown) => {
        services.notifications.push({
          kind: 'error',
          title: 'Could not start the build',
          description: cause instanceof Error ? cause.message : String(cause),
        });
      })
      .finally(() => setBusy(false));
  };

  const duplicate = () => {
    if (!profile) return;
    const id = `${activeId}-copy-${draft.length}`;
    setDraft([...draft, { ...profile, id, name: `${profile.name} copy` }]);
    setActiveId(id);
  };

  const remove = () => {
    const rest = draft.filter((candidate) => candidate.id !== activeId);
    const [next] = rest; // A project with no profile could not build.
    if (next === undefined) return;
    setDraft(rest);
    setActiveId(next.id);
  };

  // Scene ids. Empty means "the start scene only", as the profile documents.
  const scenes = profile?.scenes.length ? profile.scenes : [project.startScene];

  // Read from the raw field rather than the normalized one, so the message
  // appears while the offending character is being typed rather than on blur.
  const baseProblem = basePathProblem(profile?.basePath ?? '');
  const refusal = baseProblem ?? problem;
  const base = normalizeBasePath(profile?.basePath ?? '');

  return (
    <Modal
      title="Package"
      sections={sections}
      activeSection={activeId}
      onSelectSection={setActiveId}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={duplicate}
            {...tooltip('Duplicate this profile')}
            className="mr-auto flex items-center gap-1 rounded-sm px-2 py-1 text-2xs text-ink-muted hover:bg-surface-3 hover:text-ink"
          >
            <Copy size={11} />
            Duplicate
          </button>
          <button
            type="button"
            onClick={remove}
            disabled={draft.length <= 1}
            {...tooltip(draft.length <= 1 ? 'A project needs at least one profile' : 'Delete this profile')}
            className="flex items-center gap-1 rounded-sm px-2 py-1 text-2xs text-ink-muted hover:bg-surface-3 hover:text-error disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink-muted"
          >
            <Trash2 size={11} />
            Delete
          </button>
          <button
            type="button"
            onClick={save}
            disabled={busy || refusal !== null}
            {...tooltip(refusal)}
            className="rounded-sm px-3 py-1 text-2xs text-ink-muted hover:bg-surface-3 hover:text-ink disabled:opacity-50"
          >
            Save
          </button>
          <button
            type="button"
            onClick={build}
            // No ellipsis and disabled without a folder: the button no longer
            // asks for anything, and a label promising a question it will not
            // ask is worse than a disabled one.
            disabled={busy || !outputDir || refusal !== null}
            {...tooltip(refusal ?? (outputDir ? undefined : 'Choose an output folder first'))}
            className="rounded-sm bg-accent-dim px-3 py-1 text-2xs text-ink hover:bg-accent/40 disabled:opacity-50"
          >
            Build
          </button>
        </>
      }
    >
      {!profile ? null : (
        <section>
          <h3 className="mb-3 text-2xs font-medium text-ink">{profile.name}</h3>

          <Field label="Profile name">
            <input
              value={profile.name}
              onChange={(event) => patch({ name: event.target.value })}
              className={INPUT}
            />
          </Field>

          <Field label="Target" hint={TARGETS[profile.target].description}>
            <select
              value={profile.target}
              onChange={(event) => {
                const target = event.target.value;
                if (isTarget(target)) patch({ target });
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
              placeholder={project.name}
              onChange={(event) => patch({ title: event.target.value })}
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
              onChange={(event) => patch({ basePath: event.target.value })}
              onBlur={(event) => patch({ basePath: normalizeBasePath(event.target.value) })}
              className={INPUT}
            />
            {baseProblem ? (
              <p className="mt-1 text-2xs text-error">{baseProblem}</p>
            ) : (
              // The resolved example, so a missing trailing slash is visible
              // here rather than as a folder of 404s after the export.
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
            hint="The first one is the entry point; the rest ship beside it for a script to load. Persistent scenes ship with every profile."
          >
            <ProfileScenes known={known} ticked={scenes} persistent={persistent} onChange={(next) => patch({ scenes: next })} />
          </Field>

          <Field
            label="Include every asset"
            hint="Ships the whole project rather than what the scenes reach. Needed when a script loads an asset from its code; an asset picked in a script’s properties ships on its own."
          >
            <input
              type="checkbox"
              checked={profile.includeAllAssets}
              onChange={(event) => patch({ includeAllAssets: event.target.checked })}
            />
          </Field>

          <Field label="Output folder" hint={OUTPUT_FOLDER_HINT}>
            <div className="flex items-center gap-2">
              <p
                className={`min-w-0 flex-1 truncate py-1 text-2xs ${
                  outputDir ? 'text-ink' : 'text-ink-dim'
                }`}
                {...tooltip(outputDir)}
              >
                {outputDir ?? 'No folder chosen'}
              </p>
              <button
                type="button"
                onClick={() => {
                  // Remembered by the main process as it is chosen, not saved
                  // with the profile: Save writes the project, and this is not in it.
                  void callHost(services.host, BUILD_CHANNELS.chooseFolder, activeId)
                    // `null` is a dismissed picker: leave what was there.
                    .then((chosen) => chosen && setOutputDirs((dirs) => ({ ...dirs, [activeId]: chosen })));
                }}
                className="flex shrink-0 items-center gap-1 rounded-sm bg-surface-3 px-2 py-1 text-2xs text-ink hover:bg-surface-4"
              >
                <FolderOpen size={11} />
                Choose…
              </button>
            </div>
          </Field>
        </section>
      )}
    </Modal>
  );
}

/**
 * A profile's scenes, in the project's order: ticked to ship, the first ticked
 * the entry, a persistent scene marked — the export ships it whatever is
 * ticked. Apart from the dialog, which floats above the window, so that its
 * rows render on their own.
 */
export function ProfileScenes({
  known,
  ticked,
  persistent,
  onChange,
}: {
  readonly known: readonly SceneEntry[];
  readonly ticked: readonly SceneId[];
  readonly persistent: readonly SceneId[];
  onChange(scenes: SceneId[]): void;
}) {
  return (
    <div className="rounded-xs border border-line-soft bg-surface-0">
      {known.map((scene, index) => {
        const checked = ticked.includes(scene.id);
        const isEntry = checked && ticked[0] === scene.id;
        return (
          <label
            key={scene.id}
            className="flex items-center gap-2 border-b border-line-soft/40 px-2 py-1.5 last:border-b-0"
          >
            <input
              type="checkbox"
              checked={checked}
              onChange={(event) => {
                // Kept in the project's own order, so the entry point
                // does not change with the order things were ticked.
                const next = known
                  .filter((candidate) =>
                    candidate.id === scene.id
                      ? event.target.checked
                      : ticked.includes(candidate.id),
                  )
                  .map((candidate) => candidate.id);
                onChange(next);
              }}
            />
            <span className="flex-1 truncate text-2xs text-ink">{scene.name}</span>
            {isEntry && <span className="text-2xs text-ink-dim">entry</span>}
            {persistent.includes(scene.id) && <span className="text-2xs text-ink-dim">persistent</span>}
            {index === 0 && !checked && (
              <span className="text-2xs text-warn">start scene</span>
            )}
          </label>
        );
      })}
    </div>
  );
}
