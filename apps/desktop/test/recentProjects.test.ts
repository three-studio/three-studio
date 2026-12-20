import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppDataNotice } from '@three-studio/host-api';
import { describe, expect, it } from 'vitest';
import { createAppData } from '../src/main/appData';
import { forget, listRecent, remember } from '../src/main/recentProjects';

async function scratch() {
  const directory = await mkdtemp(join(tmpdir(), 'studio-recents-'));
  const said: AppDataNotice[] = [];
  return { directory, said, appData: createAppData(directory, (notice) => void said.push(notice)) };
}

describe('the recent projects', () => {
  it('keeps the latest first, once each, and forgets one asked', async () => {
    const { appData, directory } = await scratch();
    await remember(appData, { name: 'Races', path: '/games/Races', lastOpenedAt: 1 });
    await remember(appData, { name: 'Golf', path: '/games/Golf', lastOpenedAt: 2 });
    await remember(appData, { name: 'Races', path: '/games/Races', lastOpenedAt: 3 });

    expect((await listRecent(appData)).map((entry) => entry.name)).toEqual(['Races', 'Golf']);
    await forget(appData, '/games/Races');
    expect(JSON.parse(await readFile(join(directory, 'recent-projects.json'), 'utf8'))).toEqual({
      version: 1,
      projects: [{ name: 'Golf', path: '/games/Golf', lastOpenedAt: 2 }],
    });
  });

  it('does not read the bare array the file was before it had a version, and says so', async () => {
    const { appData, directory, said } = await scratch();
    await writeFile(
      join(directory, 'recent-projects.json'),
      JSON.stringify([{ name: 'Races', path: '/games/Races', lastOpenedAt: 1 }]),
      'utf8',
    );

    expect(await listRecent(appData)).toEqual([]);
    expect(said.map((notice) => notice.file)).toEqual(['recent-projects.json']);
  });
});
