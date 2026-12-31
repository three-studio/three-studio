import { scenesPersistent, type Setting } from '@three-studio/core';
import { saveSettings, useServices, type EditorDialog } from '@three-studio/editor';
import { callHost } from '@three-studio/host-api';
import { buildActiveProfile, buildProfiles } from '@three-studio/project-build/core';
import { BUILD_CHANNELS } from '@three-studio/project-build/host-api';
import { Modal, tooltip, type ModalSection } from '@three-studio/ui';
import { Copy, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { OutputFolder } from './OutputFolder';
import { ProfileFields } from './ProfileFields';
import { changed, duplicated, refusalOf, removed, shownProfile, type ProfilesDraft } from './profiles';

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
  const [draft, setDraft] = useState<ProfilesDraft>(() => ({
    profiles: services.settings.get(buildProfiles),
    activeId: services.settings.get(buildActiveProfile),
  }));
  // Shipped with every profile, ticked or not: the build adds them.
  const persistent = services.settings.get(scenesPersistent);
  const [busy, setBusy] = useState(false);
  // This computer's, by profile id, asked of the main process: they are not in
  // the project, so `draft` does not hold them. See `BuildProfile`. `null`
  // until it answers, and no profile is copied before: see `duplicated`.
  const [folders, setFolders] = useState<Readonly<Record<string, string>> | null>(null);

  useEffect(() => {
    void callHost(services.host, BUILD_CHANNELS.folders).then(setFolders);
  }, [services]);

  if (!project) return null;

  const { profiles, activeId } = draft;
  const profile = shownProfile(draft);
  const folder = folders?.[activeId] ?? null;
  const refusal = refusalOf(draft);
  const sections: readonly ModalSection[] = profiles.map(({ id, name }) => ({ id, label: name || id, group: 'Profiles' }));

  // Remembered by the main process as it is chosen, not saved with the
  // profile: Save writes the project, and this is not in it.
  const chooseFolder = () => {
    void callHost(services.host, BUILD_CHANNELS.chooseFolder, activeId)
      // `null` is a dismissed picker: leave what was there.
      .then((chosen) => chosen && setFolders((before) => ({ ...before, [activeId]: chosen })));
  };

  // The profiles and the one chosen, written together: the build runs the
  // active one, as the file says.
  const persist = (): Promise<void> =>
    saveSettings(services, new Map<Setting<unknown>, unknown>([[buildProfiles, draft.profiles], [buildActiveProfile, draft.activeId]]));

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

  return (
    <Modal
      title="Build"
      sections={sections}
      activeSection={activeId}
      onSelectSection={(id) => setDraft({ ...draft, activeId: id })}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={() => folders && setDraft(duplicated(draft, folders))}
            disabled={folders === null}
            {...tooltip('Duplicate this profile')}
            className="mr-auto flex items-center gap-1 rounded-sm px-2 py-1 text-2xs text-ink-muted hover:bg-surface-3 hover:text-ink"
          >
            <Copy size={11} />
            Duplicate
          </button>
          <button
            type="button"
            onClick={() => setDraft(removed(draft))}
            disabled={profiles.length <= 1}
            {...tooltip(profiles.length <= 1 ? 'A project needs at least one profile' : 'Delete this profile')}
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
            disabled={busy || folder === null || refusal !== null}
            {...tooltip(refusal ?? (folder === null ? 'Choose an output folder first' : undefined))}
            className="rounded-sm bg-accent-dim px-3 py-1 text-2xs text-ink hover:bg-accent/40 disabled:opacity-50"
          >
            Build
          </button>
        </>
      }
    >
      {profile && (
        <section>
          <h3 className="mb-3 text-2xs font-medium text-ink">{profile.name}</h3>
          <ProfileFields
            profile={profile}
            projectName={project.name}
            known={known}
            startScene={project.startScene}
            persistent={persistent}
            onChange={(changes) => setDraft(changed(draft, changes))}
          />
          <OutputFolder folder={folder} onChoose={chooseFolder} />
        </section>
      )}
    </Modal>
  );
}
