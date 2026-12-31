import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppDataNotice } from '@three-studio/host-api';
import { describe, expect, it } from 'vitest';
import { createAppData } from '../src/main/appData';
import { readOutputFolders, rememberOutputFolder } from '../../../packages/project/src/build/outputFolders';

async function scratch() {
  const directory = await mkdtemp(join(tmpdir(), 'studio-output-folders-'));
  const said: AppDataNotice[] = [];
  return {
    file: join(directory, 'output-folders.json'),
    said,
    appData: createAppData(directory, (notice) => void said.push(notice)),
  };
}

describe('the output folders file', () => {
  it('holds nothing until a folder is chosen', async () => {
    const { appData } = await scratch();
    expect(await readOutputFolders(appData, '/games/Races')).toEqual({});
  });

  it('remembers a folder per profile, and leaves every other project as found', async () => {
    const { appData } = await scratch();
    await rememberOutputFolder(appData, '/games/Races', 'web', '/builds/races');
    await rememberOutputFolder(appData, '/games/Races', 'itch', '/builds/itch');
    await rememberOutputFolder(appData, '/games/Golf', 'web', '/builds/golf');
    await rememberOutputFolder(appData, '/games/Races', 'web', '/builds/races-2');

    expect(await readOutputFolders(appData, '/games/Races')).toEqual({
      web: '/builds/races-2',
      itch: '/builds/itch',
    });
    expect(await readOutputFolders(appData, '/games/Golf')).toEqual({ web: '/builds/golf' });
  });

  it('reads nothing from a file of another version, says so, and the next choice starts it over', async () => {
    const { appData, file, said } = await scratch();
    await writeFile(file, JSON.stringify({ version: 2, projects: { '/games/Races': { web: '/x' } } }), 'utf8');

    expect(await readOutputFolders(appData, '/games/Races')).toEqual({});
    expect(said.map((notice) => notice.file)).toEqual(['output-folders.json']);

    await rememberOutputFolder(appData, '/games/Races', 'itch', '/builds/itch');
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
      version: 1,
      projects: { '/games/Races': { itch: '/builds/itch' } },
    });
  });

  it('reads nothing from a file holding a folder that is no path', async () => {
    const { appData, file, said } = await scratch();
    await writeFile(file, JSON.stringify({ version: 1, projects: { '/games/Races': { web: '/builds/races', itch: 7 } } }), 'utf8');

    expect(await readOutputFolders(appData, '/games/Races')).toEqual({});
    expect(said[0]?.message).toContain('projects./games/Races.itch: expected a string, found 7');
  });
});
