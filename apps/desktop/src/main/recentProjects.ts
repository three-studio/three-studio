import { decodeRecentProjects, type ProjectSummary, type RecentProjects } from '@three-studio/core';
import type { AppData, AppDataFile } from '@three-studio/project';

const MAX_ENTRIES = 20;

/**
 * `recent-projects.json`, the launcher's list. The bare array every install
 * wrote before the file had a version is not read: the list starts over.
 */
export const RECENT_PROJECTS_FILE: AppDataFile<RecentProjects> = {
  name: 'recent-projects.json',
  version: 1,
  decode: decodeRecentProjects,
  empty: () => ({ projects: [] }),
};

export async function listRecent(appData: AppData): Promise<ProjectSummary[]> {
  const { projects } = await appData.read(RECENT_PROJECTS_FILE);
  return projects.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
}

export async function remember(appData: AppData, summary: ProjectSummary): Promise<void> {
  // A check must not write into the user's app data. The headless harness opens
  // throwaway copies of projects, and every one of them used to land in the
  // launcher's recents — where they stay long after the folder is gone.
  if (process.env['STUDIO_SMOKE']) return;

  const existing = await listRecent(appData);
  const projects = [summary, ...existing.filter((entry) => entry.path !== summary.path)].slice(0, MAX_ENTRIES);
  await write(appData, projects);
}

export async function forget(appData: AppData, projectPath: string): Promise<void> {
  const existing = await listRecent(appData);
  await write(appData, existing.filter((entry) => entry.path !== projectPath));
}

async function write(appData: AppData, projects: ProjectSummary[]): Promise<void> {
  try {
    await appData.write(RECENT_PROJECTS_FILE, { projects });
  } catch {
    // A read-only or full userData directory degrades the recents list, which
    // is a convenience, not a correctness concern.
  }
}
