import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  SHORTCUT_PREFERENCES_VERSION,
  decodeLayoutPreferences,
  emptyLayoutPreferences,
  emptyShortcutPreferences,
  type LayoutPreferences,
  type ShortcutPreferences,
} from '@three-studio/core';
import { app } from 'electron';
import type { AppData, AppDataFile } from './appData';
import { atomicWrite } from './atomicWrite';

const SHORTCUTS_FILE_NAME = 'shortcuts.json';

function shortcutsPath(): string {
  return join(app.getPath('userData'), SHORTCUTS_FILE_NAME);
}

/**
 * `layouts.json`. A file written by another build may describe panels this
 * one lacks; starting fresh beats restoring an arrangement that cannot be
 * applied.
 */
export const LAYOUTS_FILE: AppDataFile<LayoutPreferences> = {
  name: 'layouts.json',
  version: 1,
  decode: decodeLayoutPreferences,
  empty: emptyLayoutPreferences,
};

/**
 * Written whole or not at all.
 *
 * The working layout is saved on every rearrangement, so a crash mid-write is
 * a real possibility; a half-written file would lose every saved template at
 * once.
 */
export async function saveLayoutPreferences(appData: AppData, preferences: LayoutPreferences): Promise<void> {
  try {
    await appData.write(LAYOUTS_FILE, preferences);
  } catch (cause) {
    // Swallowed here rather than in `atomicWrite`: a preferences directory that
    // cannot be written is a layout that will not come back next launch, which
    // is not worth failing the rearrangement the author just made.
    console.error('[preferences] could not save layouts:', cause);
  }
}

/**
 * The author's remapped keys, in their own file beside the layouts.
 *
 * A second file rather than a second key in `layouts.json`, because the two are
 * written on completely different rhythms: the working layout is saved on every
 * drag of a sash, and a shortcut is changed once a year. Sharing a file would
 * mean rewriting the bindings hundreds of times a session for nothing, and
 * losing them to a crash during one of those writes.
 *
 * Missing is the normal case: nobody has remapped anything until they have.
 */
export async function loadShortcutPreferences(): Promise<ShortcutPreferences> {
  try {
    const raw = await readFile(shortcutsPath(), 'utf8');
    const parsed = JSON.parse(raw) as ShortcutPreferences;
    if (parsed.version !== SHORTCUT_PREFERENCES_VERSION) return emptyShortcutPreferences();
    return parsed;
  } catch {
    return emptyShortcutPreferences();
  }
}

export async function saveShortcutPreferences(preferences: ShortcutPreferences): Promise<void> {
  try {
    await atomicWrite(shortcutsPath(), JSON.stringify(preferences, null, 2));
  } catch (cause) {
    console.error('[preferences] could not save shortcuts:', cause);
  }
}
