import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { editorAssetCacheIdleBudget, editorSnapMove, editorSnapScale, type SettingId, type SettingsJson } from '@three-studio/core';
import type { AppDataNotice } from '@three-studio/host-api';
import { describe, expect, it } from 'vitest';
import { createAppData } from '../src/main/appData';
import { createAppSettings } from '../src/main/appSettings';
import { builtInRegistries } from './registries';

/*
 * Three Studio's settings, held by the main process: read once from
 * `settings.json`, each value by its registered setting, and written at each
 * change with the file's other keys as found.
 */

const registries = builtInRegistries();

async function scratch(file?: object) {
  const directory = await mkdtemp(join(tmpdir(), 'studio-app-settings-'));
  const path = join(directory, 'settings.json');
  if (file !== undefined) await writeFile(path, JSON.stringify(file), 'utf8');
  const said: AppDataNotice[] = [];
  const told: SettingsJson[] = [];
  const settings = createAppSettings(
    createAppData(directory, (notice) => void said.push(notice)),
    registries,
    (json) => void told.push(json),
  );
  return { path, said, told, settings };
}

describe('Three Studio’s settings', () => {
  it('gives each setting its default until the file says otherwise', async () => {
    const { settings } = await scratch({ version: 1, settings: { 'editor.snap.move': 0.25 } });
    expect((await settings.values()).get(editorSnapMove)).toBe(0.25);
    expect((await settings.values()).get(editorSnapScale)).toBe(editorSnapScale.default);
  });

  it('does not read a value its setting refuses, says it once, and keeps it in the file as found', async () => {
    const { settings, said } = await scratch({ version: 1, settings: { 'editor.snap.move': 'abc' } });

    expect((await settings.values()).get(editorSnapMove)).toBe(editorSnapMove.default);
    expect((await settings.values()).get(editorSnapMove)).toBe(editorSnapMove.default);
    expect(said).toHaveLength(1);
    expect(said[0]?.message).toContain('settings.editor.snap.move: expected a finite number, found "abc"');
    expect(await settings.json()).toEqual({ 'editor.snap.move': 'abc' });
  });

  it('writes the change alone, keeps an unknown id, awaits its listeners, then tells the windows', async () => {
    const { settings, path, told } = await scratch({ version: 1, settings: { 'weather.wind': 3, 'editor.snap.scale': 0.2 } });
    const heard: string[] = [];
    settings.onChange(async (ids: ReadonlySet<SettingId>) => {
      await Promise.resolve();
      heard.push(`${[...ids].join()} before ${told.length} told`);
    });

    const written = await settings.set({ 'editor.snap.move': 0.25, 'editor.assetCache.idleBudget': 256 });

    const expected = { 'weather.wind': 3, 'editor.snap.scale': 0.2, 'editor.snap.move': 0.25 };
    expect(written).toEqual(expected);
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ version: 1, settings: expected });
    expect(heard).toEqual(['editor.snap.move,editor.assetCache.idleBudget before 0 told']);
    expect(told).toEqual([expected]);
    expect((await settings.values()).get(editorSnapMove)).toBe(0.25);
    expect((await settings.values()).get(editorAssetCacheIdleBudget)).toBe(256);
  });

  it('refuses a project setting, an unknown id and a value refused, naming them, and writes nothing', async () => {
    const { settings, path } = await scratch();

    await expect(
      settings.set({ 'rendering.shadows': false, 'weather.wind': 3, 'editor.snap.move': -1 }),
    ).rejects.toThrow(
      [
        'Three Studio settings',
        'rendering.shadows: is no application setting this version registers',
        'weather.wind: is no application setting this version registers',
        'editor.snap.move: must be more than zero',
      ].join('\n'),
    );
    await expect(readFile(path, 'utf8')).rejects.toThrow();
  });
});
