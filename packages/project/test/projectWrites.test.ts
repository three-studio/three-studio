import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertDefined, type SceneId } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import type { ProjectHost } from '../src/host';
import { createProject, type Project } from '../src/project';
import { readProject } from '../src/projectFile';
import { discoverScenes } from '../src/sceneScan';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
const host: ProjectHost = { registries, playerRoots: [], onAssetsChanged: () => undefined };

/*
 * A project has one editor window per open scene, and every one of them can
 * write `project.json`. Each write is a read, a decision and a write with
 * `await`s in between, so two of them running at once used to interleave and
 * the second would overwrite what the first had just decided — no error, no
 * conflict, and the window that lost still showing its own change.
 *
 * Windows cannot be started here, so what stands in for two of them is two
 * calls on one open project that are not awaited in turn. The interleaving is
 * the same one: these are the doors every window's call reaches, with the same
 * `await` points.
 */

/** A project with two scenes, `main` and `Boss`. */
async function races(): Promise<Project> {
  const project = await createProject(host, 'Races', await mkdtemp(join(tmpdir(), 'studio-writes-')));
  await project.createScene('Boss', null);
  return project;
}

async function idOf(project: Project, name: string): Promise<SceneId> {
  const { scenes } = await discoverScenes(project.path);
  return assertDefined(scenes.find((scene) => scene.name === name), `the scene ${name}`).id;
}

describe('two windows writing the project file at once', () => {
  it('keeps both changes rather than the later one only', async () => {
    const project = await races();
    const boss = await idOf(project, 'Boss');

    // One window choosing a start scene while another saves settings. Both
    // read the project, both write the whole of it back; unserialised, one of
    // the two writes a file built on what the other had already replaced.
    await Promise.all([project.setStartScene(boss), project.setSettings({ 'scenes.loading': 'splash' })]);

    const after = await readProject(project.path);
    expect(after.startScene).toBe(boss);
    expect(after.settings['scenes.loading']).toBe('splash');
  });

  it('survives two windows renaming two different scenes', async () => {
    const project = await races();
    const [main, boss] = [await idOf(project, 'main'), await idOf(project, 'Boss')];

    // Renaming writes no reference at all since a reference became an id — it
    // moves the file and stops. Two of them are two independent moves, and this
    // is here so they stay that way: the day a rename writes `project.json`
    // again, it has to go through the queue with everything else.
    await Promise.all([project.renameScene(main, 'Level1'), project.renameScene(boss, 'Arena')]);

    const { scenes } = await discoverScenes(project.path);
    expect(scenes.map((scene) => scene.name).sort()).toEqual(['Arena', 'Level1']);
  });

  it('never leaves a project without a scene, when each window deletes one of the last two', async () => {
    const project = await races();
    const [main, boss] = [await idOf(project, 'main'), await idOf(project, 'Boss')];

    // Each saw two scenes when it was asked; the second is refused because the
    // count is taken again inside the queue.
    const deleted = await Promise.allSettled([project.deleteScene(main), project.deleteScene(boss)]);

    expect(deleted.map((outcome) => outcome.status)).toEqual(['fulfilled', 'rejected']);
    expect((await project.load(null)).sceneId).toBe(boss);
  });

  it('runs the next change after one of them throws', async () => {
    const project = await races();
    const boss = await idOf(project, 'Boss');

    // A queue whose tail carries a rejection stops running anything behind it,
    // and the changes that throw here are ordinary ones: a setting refused, a
    // last scene refused.
    const refused = project.setSettings({ 'scenes.loading': 7 });
    const next = project.setStartScene(boss);

    await expect(refused).rejects.toThrow('scenes.loading');
    expect((await next).project.startScene).toBe(boss);
  });
});
