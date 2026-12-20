import type { Setting } from '@three-studio/core';
import { createElement, type ComponentType, type ReactNode } from 'react';
import type { SettingsDraft } from './draft';

/** What a drawer is handed: its setting's value, typed by its handle, and where a new one goes. */
export interface DrawerProps<T> {
  readonly value: T;
  onChange(value: T): void;
  /** Why the value last put will not do, or `null`: the drawer says it where its rows are. */
  readonly problem: string | null;
}

/**
 * A setting's row drawn by a component of its own, for what a derived row
 * cannot say: a list, a scene, a choice read live from the device server.
 *
 * The pairing of the setting and the component's type is kept in a closure,
 * so the view — which holds drawers of every type — hands each its value with
 * no assertion.
 *
 * The value is the one held or last accepted: a drawer whose rows can be made
 * to hold a refused value (two layers of one name) keeps what was typed in its
 * own state, and the problem says why Save waits.
 */
export interface SettingDrawer {
  readonly setting: Setting<unknown>;
  render(draft: SettingsDraft, put: (setting: Setting<unknown>, value: unknown) => void): ReactNode;
}

export function settingDrawer<T>(setting: Setting<T>, component: ComponentType<DrawerProps<T>>): SettingDrawer {
  return {
    setting,
    render: (draft, put) =>
      createElement(component, {
        value: draft.value(setting),
        onChange: (value: T) => put(setting, value),
        problem: draft.problem(setting),
      }),
  };
}
