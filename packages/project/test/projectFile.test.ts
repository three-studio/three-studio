import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENGINE_VERSION, PROJECT_FILE_NAME, PROJECT_FORMAT_VERSION, SCENES_DIR, buildProfiles, isRecord } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import type { ProjectHost } from '../src/host';
import { createProject, openProject, type Project } from '../src/project';
import { ProjectError, readProject } from '../src/projectFile';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
const host: ProjectHost = { registries, playerRoots: [], onAssetsChanged: () => undefined };

/*
 * `project.json` as the main process reads it: decoded, and refused with its
 * diagnostics — the file, then each field and its fault — when it is of another
 * format or malformed. Before a scene is read, so that an older project is
 * refused at the door rather than opened half-way. Nothing is filled in,
 * nothing converted, and reading never writes: opening a project must not put
 * it in somebody's diff.
 */

/** A project as `createProject` makes it, in a throwaway folder. */
async function created(): Promise<{ project: Project; root: string; file: string }> {
  const parent = await mkdtemp(join(tmpdir(), 'studio-project-'));
  const project = await createProject(host, 'Decoded', parent);
  return { project, root: project.path, file: join(project.path, PROJECT_FILE_NAME) };
}

/** The project's file with `change` applied to it as a record. */
async function rewritten(file: string, change: (project: Record<string, unknown>) => void): Promise<void> {
  const project: unknown = JSON.parse(await readFile(file, 'utf8'));
  if (!isRecord(project)) throw new Error(`${file} holds no project`);
  change(project);
  await writeFile(file, JSON.stringify(project, null, 2), 'utf8');
}

describe('a project file', () => {
  it('reads back as `createProject` made it', async () => {
    const { project, root } = await created();

    expect(await readProject(root)).toEqual({
      version: PROJECT_FORMAT_VERSION,
      name: 'Decoded',
      engineVersion: ENGINE_VERSION,
      startScene: (await project.load(null)).sceneId,
      settings: {},
    });
  });

  it('is refused at another version, in one line naming the file and both versions', async () => {
    const { root, file } = await created();
    await rewritten(file, (project) => (project['version'] = PROJECT_FORMAT_VERSION - 1));

    const refusal = readProject(root);
    await expect(refusal).rejects.toBeInstanceOf(ProjectError);
    await expect(refusal).rejects.toThrow(
      `${file}\nversion: written in format ${PROJECT_FORMAT_VERSION - 1}; this build reads format ${PROJECT_FORMAT_VERSION} and does not convert it`,
    );
  });

  it('is refused before a scene is read or written, by every door to it', async () => {
    const { project, root, file } = await created();
    const scenePath = `${SCENES_DIR}/main.scene.json`;
    const { sceneId, sceneJson } = await project.load(null);
    // As a pull does it, under a project that is already open.
    await rewritten(file, (written) => (written['version'] = PROJECT_FORMAT_VERSION + 1));

    const refusal = `${file}\nversion: written in format ${PROJECT_FORMAT_VERSION + 1}`;
    await expect(openProject(host, root)).rejects.toThrow(refusal);
    await expect(project.load(null)).rejects.toThrow(refusal);
    await expect(project.readScene(scenePath)).rejects.toThrow(refusal);
    await expect(project.saveScene(scenePath, '{}')).rejects.toThrow(refusal);
    await expect(project.createScene('Boss', null)).rejects.toThrow(refusal);
    await expect(project.duplicateScene(sceneId, 'Boss')).rejects.toThrow(refusal);
    await expect(project.renameScene(sceneId, 'Boss')).rejects.toThrow(refusal);
    await expect(project.deleteScene(sceneId)).rejects.toThrow(refusal);
    await expect(project.setStartScene(sceneId)).rejects.toThrow(refusal);
    await expect(project.setSettings({})).rejects.toThrow(refusal);
    expect(await readdir(join(root, SCENES_DIR))).toEqual(['main.scene.json']);
    expect(await readFile(join(root, scenePath), 'utf8')).toBe(sceneJson);
  });

  it('is refused with each malformed field where it sits', async () => {
    const { root, file } = await created();
    await rewritten(file, (project) => {
      project['scenes'] = [];
      project['engineVersion'] = 6;
    });

    await expect(readProject(root)).rejects.toThrow(
      [file, 'engineVersion: expected a string, found 6', 'scenes: is no field this build reads'].join('\n'),
    );
  });

  it('writes every setting at its default as no override', async () => {
    const { file } = await created();
    const written: unknown = JSON.parse(await readFile(file, 'utf8'));

    expect(isRecord(written) && written['settings']).toEqual({});
  });

  it('is refused at open for a setting its registered setting refuses, naming where it sits', async () => {
    const { root, file } = await created();
    await rewritten(file, (project) => {
      project['settings'] = { 'project-build.profiles': [...buildProfiles.default, { ...buildProfiles.default[0], id: 'itch', name: 3 }] };
    });

    await expect(openProject(host, root)).rejects.toThrow(
      [file, 'settings.project-build.profiles.1.name: expected a string, found 3'].join('\n'),
    );
  });

  it('opens with a setting this build does not register, kept as found', async () => {
    const { root, file } = await created();
    await rewritten(file, (project) => (project['settings'] = { 'weather.wind': { speed: 3 } }));

    const opened = await (await openProject(host, root)).load(null);
    expect(opened.project.settings).toEqual({ 'weather.wind': { speed: 3 } });
  });

  it('is refused when it is not JSON at all', async () => {
    const { root, file } = await created();
    await writeFile(file, '{ "version": ', 'utf8');

    await expect(readProject(root)).rejects.toThrow(`${PROJECT_FILE_NAME} is not valid JSON.`);
  });

  it('is never written by being read, refused or not', async () => {
    const { root, file } = await created();
    const before = await readFile(file, 'utf8');
    await readProject(root);
    expect(await readFile(file, 'utf8')).toBe(before);

    await rewritten(file, (project) => (project['version'] = 2));
    const refused = await readFile(file, 'utf8');
    await expect(readProject(root)).rejects.toThrow(ProjectError);
    expect(await readFile(file, 'utf8')).toBe(refused);
  });
});
