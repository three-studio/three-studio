import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ASSETS_DIR,
  CACHE_DIR,
  ENGINE_VERSION,
  PROJECT_FILE_NAME,
  SCENES_DIR,
  assetKindInfo,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import type { ProjectHost } from '../src/host';
import { createProject, type Project } from '../src/project';
import { readProject } from '../src/projectFile';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
const host: ProjectHost = { registries, playerRoots: [], onAssetsChanged: () => undefined };

/*
 * What a brand new project has in it, which is a promise made once and kept
 * for the life of the project: an author never scaffolds a second time, so
 * anything missing here is missing for good — they find the gap months later
 * and fill it by hand, if they work out that it was a gap at all.
 */

/** A new project in a throwaway parent directory. */
async function scaffold(): Promise<Project> {
  return createProject(host, 'Fresh', await mkdtemp(join(tmpdir(), 'studio-new-')));
}

describe('the folders a new project starts with', () => {
  it('gives every importer somewhere to import into', async () => {
    const { path } = await scaffold();

    // Derived on both sides, and that is the point of the test: the list here
    // used to be four names typed into `createProject`, so `prefabs`, `shaders`
    // and `audio` had importers and no folder. An importer added with a new
    // `directory` now brings its folder with it, and this fails if anyone types
    // the list back in.
    const declared = [...new Set([...assetKindInfo(registries).values()].map((it) => it.directory))];
    expect((await readdir(join(path, ASSETS_DIR))).sort()).toEqual(declared.sort());
  });

  it('has a scene to open and a cache to write into', async () => {
    const project = await scaffold();

    expect(await readdir(join(project.path, SCENES_DIR))).toEqual(['main.scene.json']);
    const opened = await project.load(null);
    expect(opened.summary).toMatchObject({ name: 'Fresh', path: project.path });
    expect(opened.scenePath).toBe(`${SCENES_DIR}/main.scene.json`);
    expect(opened.sceneId).toBe(opened.project.startScene);
  });
});

describe('the cache and the repository around it', () => {
  it('ignores the cache from the project root, not only from inside it', async () => {
    const { path } = await scaffold();

    // A project committed without this brings its own build output and
    // thumbnails along, and the author has no reason to suspect the folder is
    // there. The one inside `.studio/` does not cover it: git never looks in a
    // directory that nothing has asked it to track.
    expect(await readFile(join(path, '.gitignore'), 'utf8')).toBe(`${CACHE_DIR}/\n`);
    expect(await readFile(join(path, CACHE_DIR, '.gitignore'), 'utf8')).toBe('*\n');
  });
});

describe('engineVersion', () => {
  it('names the build that last wrote the file, not the one that made it', async () => {
    const project = await scaffold();
    const made = await readProject(project.path);
    expect(made.engineVersion).toBe(ENGINE_VERSION);

    // As a project carried forward from an older build arrives: the value on
    // disk is whatever wrote it last, and this build writing it is what makes
    // that true again. Project Settings shows this field, so a stale one is a
    // wrong answer to the first question a bug report asks.
    await writeFile(join(project.path, PROJECT_FILE_NAME), JSON.stringify({ ...made, engineVersion: '0.0.1' }), 'utf8');
    const { project: written } = await project.setSettings({ 'scenes.loading': made.startScene });

    expect((await readProject(project.path)).engineVersion).toBe(ENGINE_VERSION);
    // Stamped on the object handed back too: it is the one that goes to the
    // window, and the two must not disagree.
    expect(written.engineVersion).toBe(ENGINE_VERSION);
  });
});
