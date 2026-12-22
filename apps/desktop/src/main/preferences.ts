import { decodeLayoutPreferences, emptyLayoutPreferences, type LayoutPreferences } from '@three-studio/core';
import type { AppData, AppDataFile } from '@three-studio/project';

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
