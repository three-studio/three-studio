import {
  formatDiagnostics,
  noOverrides,
  readSettings,
  type CoreRegistries,
  type Setting,
  type SettingScope,
  type SettingsJson,
  type SettingsValues,
} from '@three-studio/core';
import type { StudioBridge } from '@three-studio/host-api';
import { createStore } from 'zustand';
import type { ConsoleService } from './console';
import type { ProjectService } from './project';
import type { ReadonlyStore } from './store';

/** The settings this window reads, each scope's values as last adopted. */
export interface SettingsState {
  /** The project's, from its `project.json` as the main process last handed it over. */
  readonly project: SettingsValues;
  /** Three Studio's, from its `settings.json` as the main process holds it. */
  readonly application: SettingsValues;
}

/**
 * The window's settings, read by their handles: what the edit view, Play,
 * a module's dialog and every page of the settings read, so that none of them decodes
 * a settings JSON for itself.
 */
export interface SettingsService {
  readonly store: ReadonlyStore<SettingsState>;
  /** This setting's value, by its scope. */
  get<T>(setting: Setting<T>): T;
  /** Reads the project's settings anew: the project service calls it with every project file it takes on. */
  adoptProject(json: SettingsJson): void;
  /**
   * Reads Three Studio's settings from the main process: the window's root,
   * before the first render, so that nothing is drawn with a default the
   * person changed. A window that cannot ask keeps the defaults, said.
   */
  load(): Promise<void>;
  /** Writes Three Studio's settings named, through the main process, and takes on what the file then holds. */
  setApplication(change: SettingsJson): Promise<void>;
}

export function createSettingsService(
  registries: Pick<CoreRegistries, 'settings'>,
  console: Pick<ConsoleService, 'append'>,
  host: Pick<StudioBridge, 'settings'>,
): SettingsService {
  const store = createStore<SettingsState>()(() => ({ project: noOverrides(), application: noOverrides() }));
  // A value refused is not read and is said by the main process, once, in
  // every window: saying it here too would say it again in each.
  const adoptApplication = (json: SettingsJson): void =>
    store.setState({ application: readSettings(registries, 'application', json, ['settings']).values });
  // For the window's life, as the services are: another window's change.
  host.settings.onChanged(adoptApplication);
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
    async load() {
      try {
        adoptApplication(await host.settings.application());
      } catch (cause) {
        console.append('error', `Three Studio's settings could not be read; their defaults stand.\n${String(cause)}`);
      }
    },
    async setApplication(change) {
      adoptApplication(await host.settings.setApplication(change));
    },
  };
}

/**
 * Saves the settings a view changed: each scope's to its file — the project's
 * through `project.json`, Three Studio's through `settings.json`, each then
 * adopted by every window. The settings named and no others, so a change
 * another window made since the view opened stays.
 */
export async function saveSettings(
  services: {
    readonly project: Pick<ProjectService, 'setSettings'>;
    readonly settings: Pick<SettingsService, 'setApplication'>;
  },
  change: ReadonlyMap<Setting<unknown>, unknown>,
): Promise<void> {
  const of = (scope: SettingScope): SettingsJson =>
    Object.fromEntries([...change].filter(([setting]) => setting.scope === scope).map(([setting, value]) => [setting.id, value]));
  const project = of('project');
  const application = of('application');
  if (Object.keys(project).length > 0) await services.project.setSettings(project);
  if (Object.keys(application).length > 0) await services.settings.setApplication(application);
}
