import { decodeProjectSettings, unwrap, withSetting } from '@three-studio/core';
import { FILE_MENU } from '@three-studio/editor';
import { createProject, openProject } from '@three-studio/project';
import { buildActiveProfile, buildProfiles } from '@three-studio/project-build/core';
import { BUILD_CHANNELS } from '@three-studio/project-build/host-api';
import { readFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { currentContext } from '../../../packages/editor/src/commands/command';
import { buildMenu } from '../../../packages/editor/src/shell/menus';
import { builtInRegistries as kernelWindow } from '../../../packages/editor/test/registries';
import { testServices } from '../../../packages/editor/test/services';
import { builtInRegistries as kernel } from '../../../packages/project/test/registries';
import { commandLine } from '../../../test/samples/commandLine';
import { builtInRegistries } from './registries';
import { builtInRegistries as windowRegistries } from './windowRegistries';

/*
 * The build is a module, so an editor and a command line do without it: nothing
 * of it is left in what they offer, and a project it saved settings in is one
 * they open and write as they found it.
 */

const fileMenu = (registries: ReturnType<typeof windowRegistries>): (string | undefined)[] =>
  buildMenu(registries, FILE_MENU, currentContext(registries, testServices({ registries }))).map((entry) => entry?.label);

describe('a window', () => {
  it('offers a build in its File menu', () => {
    expect(fileMenu(windowRegistries())).toEqual(['Open Project…', 'Close Project', undefined, 'Package…']);
  });

  it('without the module, has no row for one, no command and no setting of it', () => {
    const registries = kernelWindow();
    expect(fileMenu(registries)).toEqual(['Open Project…', 'Close Project']);
    const ids = [...registries.commands.values(), ...registries.menuSections.values(), ...registries.settings.values()].map(({ id }) => String(id));
    expect(ids.filter((id) => id.startsWith('project-build'))).toEqual([]);
  });
});

describe('a main process without the module', () => {
  it('serves none of its channels', () => {
    const served = (registries: ReturnType<typeof kernel>) => registries.channels.values().map(({ id }) => id);
    const [with_, without] = [served(builtInRegistries()), served(kernel())];
    for (const { name } of Object.values(BUILD_CHANNELS)) {
      expect(with_).toContain(name);
      expect(without).not.toContain(name);
    }
  });

  it('opens a project with its settings saved, and writes them back unchanged beside one of its own', async () => {
    const root = await mkdtemp(join(tmpdir(), 'studio-removed-'));
    const made = await createProject({ registries: builtInRegistries(), onAssetsChanged: () => undefined }, 'Races', root);
    const saved = { ...withSetting({}, buildProfiles, [...buildProfiles.default.map((profile) => ({ ...profile, id: 'itch' }))]), [buildActiveProfile.id]: 'itch' };
    await made.setSettings(saved);

    const project = await openProject({ registries: kernel(), onAssetsChanged: () => undefined }, made.path);
    await project.setSettings({ 'simulation.maxSubsteps': 8 });

    const file: unknown = JSON.parse(await readFile(join(made.path, 'project.json'), 'utf8'));
    expect(file).toMatchObject({ settings: { ...saved, 'simulation.maxSubsteps': 8 } });
    const { project: found } = await project.load(null);
    expect(unwrap(decodeProjectSettings(builtInRegistries(), found.settings), 'settings').get(buildActiveProfile)).toBe('itch');
  });
});

describe('a command line that is handed nothing to build with', () => {
  it('says so, and still checks the project', async () => {
    const { project, out, run } = await commandLine();

    const none = { status: 1, printed: [], said: ['Error: This command line builds no game: the module that does is not in it.'] };
    expect(await run('build', project.path, '--out', out)).toEqual(none);
    expect(await run('verify', out)).toEqual(none);
    expect((await run('check', project.path)).status).toBe(0);
  });
});
