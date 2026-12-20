import {
  formatDiagnostics,
  noOverrides,
  readSettings,
  type CoreRegistries,
  type Setting,
  type SettingsJson,
  type SettingsValues,
} from '@three-studio/core';
import { createStore } from 'zustand';
import type { ConsoleService } from './console';
import type { ProjectService } from './project';
import type { ReadonlyStore } from './store';

/** The settings this window reads, each scope's values as last adopted. */
export interface SettingsState {
  /** The project's, from its `project.json` as the main process last handed it over. */
  readonly project: SettingsValues;
  readonly application: SettingsValues;
}

/**
 * The window's settings, read by their handles: what the edit view, Play,
 * Package… and every page of the settings read, so that none of them decodes
 * a settings JSON for itself.
 */
export interface SettingsService {
  readonly store: ReadonlyStore<SettingsState>;
  /** This setting's value, by its scope. */
  get<T>(setting: Setting<T>): T;
  /** Reads the project's settings anew: the project service calls it with every project file it takes on. */
  adoptProject(json: SettingsJson): void;
}

export function createSettingsService(
  registries: Pick<CoreRegistries, 'settings'>,
  console: Pick<ConsoleService, 'append'>,
): SettingsService {
  const store = createStore<SettingsState>()(() => ({ project: noOverrides(), application: noOverrides() }));
  return {
    store,
    get: (setting) => store.getState()[setting.scope].get(setting),
    adoptProject(json) {
      const { values, refused } = readSettings(registries, 'project', json, ['settings']);
      // The main process refused the project at open for any of these, with
      // the same registries' core; one here means a window's module reads a
      // setting the main's build does not, and its default stands meanwhile.
      if (refused.length > 0) console.append('error', formatDiagnostics('project.json', refused));
      store.setState({ project: values });
    },
  };
}

/**
 * Saves the settings a view changed: each scope's to its file — the project's
 * through `project.json`, which every window then adopts. The settings named
 * and no others, so a change another window made since the view opened stays.
 */
export async function saveSettings(
  services: { readonly project: Pick<ProjectService, 'setSettings'> },
  change: ReadonlyMap<Setting<unknown>, unknown>,
): Promise<void> {
  const project = Object.fromEntries([...change].filter(([setting]) => setting.scope === 'project').map(([setting, value]) => [setting.id, value]));
  if (Object.keys(project).length > 0) await services.project.setSettings(project);
}
