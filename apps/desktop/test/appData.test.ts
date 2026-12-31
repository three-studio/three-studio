import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checks, RecordReader, type DecodePath, type Decoded } from '@three-studio/core';
import type { AppDataNotice } from '@three-studio/host-api';
import { describe, expect, it } from 'vitest';
import type { AppDataFile } from '@three-studio/project';
import { createAppData } from '../src/main/appData';

/*
 * Three Studio's own files, read alike: decoded past the version stamped, and
 * a file not read said once a run while its empty value stands.
 */

interface Counter {
  count: number;
}

function decodeCounter(value: unknown, path: DecodePath): Decoded<Counter> {
  const counter = new RecordReader(value, path);
  return counter.done({ count: counter.read('count', checks.number) });
}

const COUNTER: AppDataFile<Counter> = { name: 'counter.json', version: 2, decode: decodeCounter, empty: () => ({ count: 0 }) };

async function scratch() {
  const directory = await mkdtemp(join(tmpdir(), 'studio-app-data-'));
  const said: AppDataNotice[] = [];
  return { directory, said, appData: createAppData(directory, (notice) => void said.push(notice)) };
}

describe('a file of Three Studio’s own data', () => {
  it('stands at its empty value when missing, and says nothing', async () => {
    const { appData, said } = await scratch();
    expect(await appData.read(COUNTER)).toEqual({ count: 0 });
    expect(said).toEqual([]);
  });

  it('is read past its version, and written stamped with it', async () => {
    const { appData, directory } = await scratch();
    await appData.write(COUNTER, { count: 4 });

    expect(JSON.parse(await readFile(join(directory, 'counter.json'), 'utf8'))).toEqual({ version: 2, count: 4 });
    expect(await appData.read(COUNTER)).toEqual({ count: 4 });
  });

  it('is not read at another version, said once across two reads', async () => {
    const { appData, directory, said } = await scratch();
    await writeFile(join(directory, 'counter.json'), JSON.stringify({ version: 1, count: 4 }), 'utf8');

    expect(await appData.read(COUNTER)).toEqual({ count: 0 });
    expect(await appData.read(COUNTER)).toEqual({ count: 0 });
    expect(said).toEqual([
      {
        file: 'counter.json',
        message: `${join(directory, 'counter.json')}\nversion: written in format 1; this version reads format 2 and does not convert it`,
      },
    ]);
  });

  it('is not read when its content is refused, or no JSON, said once', async () => {
    const { appData, directory, said } = await scratch();
    await writeFile(join(directory, 'counter.json'), JSON.stringify({ version: 2, count: 'four' }), 'utf8');

    expect(await appData.read(COUNTER)).toEqual({ count: 0 });
    await writeFile(join(directory, 'counter.json'), '{ "version": 2,', 'utf8');
    expect(await appData.read(COUNTER)).toEqual({ count: 0 });

    expect(said).toHaveLength(1);
    expect(said[0]?.message).toContain('count: expected a finite number, found "four"');
  });

  it('is said at a fault its reader found inside it, once with the file’s others', async () => {
    const { appData, directory, said } = await scratch();
    appData.refuse(COUNTER, [{ code: 'field.invalid', message: 'is wrong', path: ['count'] }]);
    appData.refuse(COUNTER, [{ code: 'field.invalid', message: 'is wrong again', path: ['count'] }]);

    expect(said.map((notice) => notice.message)).toEqual([`${join(directory, 'counter.json')}\ncount: is wrong`]);
  });
});

