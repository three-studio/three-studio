import { renderingAntialias, renderingForceWebGL, type Setting, type SettingsCategoryId } from '@three-studio/core';
import { Modal, tooltip, type ModalSection } from '@three-studio/ui';
import { useState, type ReactNode } from 'react';
import { useRegistries } from '../registriesContext';
import { useServices } from '../servicesContext';
import { saveSettings } from '../services/settings';
import type { EditorDialog } from '../services/ui';
import { DerivedRow, hasDerivedRow } from '../settings/DerivedRow';
import { draftOf, type SettingsDraft } from '../settings/draft';
import { settingsPages, type SettingsPage, type SettingsRow } from '../settings/pages';
import { Contained } from './Contained';

/*
 * Project Settings and Three Studio Settings: one view, its pages the
 * registered categories, its rows derived from the settings' fields or drawn
 * by a category's drawers.
 *
 * Unity and Unreal both keep the project's with the project and in version
 * control, and a person's own beside them in the same kind of window; only
 * settings something reads are registered, so every row does something.
 */

const GROUPS = { project: 'Project', application: 'Three Studio' } as const;

/**
 * A row of a page. A drawer is contained: one that throws gives way to its
 * setting's derived row where its field has one, else to nothing, said once.
 */
export function settingRow(
  row: SettingsRow,
  draft: SettingsDraft,
  put: (setting: Setting<unknown>, value: unknown) => void,
): ReactNode {
  if (row.kind === 'section') {
    return (
      <h4 key={`section ${row.title}`} className="mb-2 mt-4 text-2xs uppercase tracking-wide text-ink-dim">
        {row.title}
      </h4>
    );
  }
  const { setting, drawer } = row;
  const derived = hasDerivedRow(setting.field) ? (
    <DerivedRow
      field={setting.field}
      hint={setting.hint}
      value={draft.shown(setting)}
      problem={draft.problem(setting)}
      onChange={(value) => put(setting, value)}
    />
  ) : null;
  if (drawer === null) return <div key={setting.id}>{derived}</div>;
  return (
    <Contained key={setting.id} contribution={{ kind: 'setting drawer', id: setting.id }} fallback={derived}>
      {drawer.render(draft, put)}
    </Contained>
  );
}

/** A page's body: its title, its category's page, then its rows. */
export function SettingsPageBody({ page, draft, put }: { page: SettingsPage; draft: SettingsDraft; put: (setting: Setting<unknown>, value: unknown) => void }) {
  const Page = page.category?.page;
  return (
    <section>
      <h3 className="mb-3 text-2xs font-medium text-ink">{page.label}</h3>
      {Page !== undefined && (
        <Contained contribution={{ kind: 'settings page', id: page.id }}>
          <Page />
        </Contained>
      )}
      {page.rows.map((row) => settingRow(row, draft, put))}
    </section>
  );
}

/** The settings, opened on one of their pages. */
export function settingsDialog(category: SettingsCategoryId): EditorDialog {
  return { id: 'settings', component: ({ onClose }) => <SettingsDialog category={category} onClose={onClose} /> };
}

function SettingsDialog({ category, onClose }: { category: SettingsCategoryId; onClose: () => void }) {
  const registries = useRegistries();
  const services = useServices();
  // Built when opened: a part activates nothing while the window runs.
  const [pages] = useState(() => settingsPages(registries));
  const [current, setCurrent] = useState<string>(category);
  const [draft, setDraft] = useState(() => draftOf(services.settings.store.getState()));
  const [saving, setSaving] = useState(false);

  const page = pages.find((candidate) => candidate.id === current) ?? pages[0];
  const sections: ModalSection[] = pages.map((entry) => ({ id: entry.id, label: entry.label, group: GROUPS[entry.scope] }));
  const put = (setting: Setting<unknown>, value: unknown) => setDraft((before) => before.put(setting, value));

  const save = () => {
    const change = draft.change();
    setSaving(true);
    void saveSettings(services, change)
      .then(() => {
        // Named rather than implied: these two take effect on the next
        // renderer only, and a change that silently does nothing until an
        // unrelated action reads as broken.
        const restart = change.has(renderingForceWebGL) || change.has(renderingAntialias);
        services.notifications.push({
          kind: 'success',
          title: 'Settings saved',
          ...(restart ? { description: 'Backend and antialiasing apply when the editor restarts.' } : {}),
        });
        onClose();
      })
      .catch((cause: unknown) => {
        services.notifications.push({
          kind: 'error',
          title: 'Could not save the settings',
          description: cause instanceof Error ? cause.message : String(cause),
        });
      })
      .finally(() => setSaving(false));
  };

  return (
    <Modal
      title="Settings"
      sections={sections}
      activeSection={page?.id ?? ''}
      onSelectSection={setCurrent}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-sm px-3 py-1 text-2xs text-ink-muted hover:bg-surface-3 hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving || draft.blocked !== null}
            onClick={save}
            {...tooltip(draft.blocked)}
            className="rounded-sm bg-accent-dim px-3 py-1 text-2xs text-ink hover:bg-accent/40 disabled:opacity-50"
          >
            Save
          </button>
        </>
      }
    >
      {page !== undefined && <SettingsPageBody key={page.id} page={page} draft={draft} put={put} />}
    </Modal>
  );
}
