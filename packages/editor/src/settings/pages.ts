import type { Registry, Setting, SettingId, SettingScope, SettingsCategoryId } from '@three-studio/core';
import type { SettingsCategory } from '../registries';
import type { SettingDrawer } from './drawer';

/** A row of a page: a heading where a section starts, or a setting with the drawer that draws it, if any. */
export type SettingsRow =
  | { readonly kind: 'section'; readonly title: string }
  | { readonly kind: 'setting'; readonly setting: Setting<unknown>; readonly drawer: SettingDrawer | null };

/** A page of the settings view, as its list and its body show it. */
export interface SettingsPage {
  readonly id: SettingsCategoryId;
  readonly label: string;
  readonly scope: SettingScope;
  /** `null` for a category its settings name and no part registered. */
  readonly category: SettingsCategory | null;
  readonly rows: readonly SettingsRow[];
}

const SCOPES: readonly SettingScope[] = ['project', 'application'];

/** A page's rows: its settings in registration order but those not shown, a heading where a section starts. */
function rowsOf(settings: readonly Setting<unknown>[], category: SettingsCategory | null): SettingsRow[] {
  const rows: SettingsRow[] = [];
  let section: string | undefined;
  for (const setting of settings) {
    if (setting.field.shown === false) continue;
    if (setting.section !== undefined && setting.section !== section) rows.push({ kind: 'section', title: setting.section });
    section = setting.section ?? section;
    const drawer = category?.drawers?.find((candidate) => candidate.setting === setting) ?? null;
    rows.push({ kind: 'setting', setting, drawer });
  }
  return rows;
}

/**
 * Every page, the project's first and then Three Studio's, each group by its
 * categories' order. A category its settings name and no part registered — a
 * module whose editor part is absent — gets a page named by its id, after its
 * group's: nothing registered goes unseen.
 */
export function settingsPages(registries: {
  readonly settings: Registry<SettingId, Setting<unknown>>;
  readonly settingsCategories: Registry<SettingsCategoryId, SettingsCategory>;
}): SettingsPage[] {
  const settings = registries.settings.values();
  const settingsOf = (id: SettingsCategoryId) => settings.filter((setting) => setting.category === id);
  const unregistered = new Map<SettingsCategoryId, SettingScope>();
  for (const setting of settings) {
    if (registries.settingsCategories.get(setting.category) === undefined && !unregistered.has(setting.category)) {
      unregistered.set(setting.category, setting.scope);
    }
  }
  return SCOPES.flatMap((scope) => [
    // `sort` is stable: two categories of one order keep their registration's.
    ...registries.settingsCategories
      .values()
      .filter((category) => category.scope === scope)
      .sort((a, b) => a.order - b.order)
      .map((category) => ({ id: category.id, label: category.label, scope, category, rows: rowsOf(settingsOf(category.id), category) })),
    ...[...unregistered]
      .filter(([, own]) => own === scope)
      .map(([id]) => ({ id, label: id, scope, category: null, rows: rowsOf(settingsOf(id), null) })),
  ]);
}
