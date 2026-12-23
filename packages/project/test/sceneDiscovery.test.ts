import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PROJECT_FILE_NAME,
  PROJECT_FORMAT_VERSION,
  SCENES_DIR,
  assertDefined,
  createEmptyScene,
  fixedId,
  serializeScene,
  type OpenProject,
  type ProjectFile,
  type SceneEntry,
  type SceneId,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import type { ProjectHost } from '../src/host';
import { openProject } from '../src/project';
import { ProjectError } from '../src/projectFile';
import { discoverScenes } from '../src/sceneScan';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
const host: ProjectHost = { registries, playerRoots: [], onAssetsChanged: () => undefined };

/*
 * `scenes/` is the list of scenes. `project.json` used to hold a copy of it,
 * and every failure below is one that copy caused: a scene added in the Finder
 * was invisible, a scene deleted there stopped the project from opening at all,
 * and neither could be fixed from inside the editor because the editor could
 * not see the file it was arguing with.
 *
 * The new case the copy could not produce is two files claiming one id, which a
 * duplicate in the Finder makes in one keystroke. The decision — the first by
 * path order wins, the other is listed and flagged, neither is lost — is pinned
 * at the bottom.
 */

/** A project on disk with the named scenes, `startScene` on the first. */
async function projectWith(paths: readonly string[]): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'studio-discover-'));
  await mkdir(join(root, SCENES_DIR), { recursive: true });

  const ids: SceneId[] = [];
  for (const path of paths) {
    const document = createEmptyScene(path);
    await mkdir(join(root, SCENES_DIR, ...path.split('/').slice(0, -1)), { recursive: true });
    await writeFile(join(root, SCENES_DIR, `${path}.scene.json`), serializeScene(registries, document), 'utf8');
    ids.push(document.id);
  }

  const project: ProjectFile = {
    version: PROJECT_FORMAT_VERSION,
    name: 'Discovery',
    engineVersion: '0.1.0',
    startScene: assertDefined(ids[0], 'the first scene'),
    settings: {},
  };
  await writeFile(join(root, PROJECT_FILE_NAME), JSON.stringify(project, null, 2), 'utf8');
  return root;
}

/** What a window opening the project gets, on the scene it asked for or the start one. */
async function load(root: string, wanted: SceneId | null = null): Promise<OpenProject> {
  return (await openProject(host, root)).load(wanted);
}

describe('the scenes of a project are the files under scenes/', () => {
  it('finds a scene copied in beside the others', async () => {
    const root = await projectWith(['main']);
    // What a person does in the Finder, and what used to leave them with a file
    // the editor would not show and no way to make it.
    await cp(
      join(root, SCENES_DIR, 'main.scene.json'),
      join(root, SCENES_DIR, 'Arena.scene.json'),
    );
    // Its own id, as a scene authored anywhere else would have; the same id is
    // the case pinned further down.
    await writeFile(
      join(root, SCENES_DIR, 'Arena.scene.json'),
      serializeScene(registries, createEmptyScene('Arena')),
      'utf8',
    );

    expect((await discoverScenes(root)).scenes.map((scene) => scene.name)).toEqual(['Arena', 'main']);
  });

  it('finds scenes in folders under scenes/, named by their file', async () => {
    const root = await projectWith(['main', 'levels/Boss']);
    const { scenes } = await discoverScenes(root);

    expect(scenes.map((scene) => scene.path)).toEqual([
      `${SCENES_DIR}/levels/Boss.scene.json`,
      `${SCENES_DIR}/main.scene.json`,
    ]);
    expect(scenes.map((scene) => scene.name)).toEqual(['Boss', 'main']);
  });

  it('ignores what is not a scene file', async () => {
    const root = await projectWith(['main']);
    await writeFile(join(root, SCENES_DIR, 'notes.txt'), 'nothing to see', 'utf8');
    // The shape an interrupted write leaves behind: `atomicWrite` stages beside
    // the target under an id of its own, and a crash is the one way one stays.
    await writeFile(join(root, SCENES_DIR, 'main.scene.json.a1b2c3d4.tmp'), '{}', 'utf8');

    expect((await discoverScenes(root)).scenes.map((scene) => scene.name)).toEqual(['main']);
  });

  /*
   * One unreadable file is one scene missing, not a project that will not open.
   * `project.json` requiring its list is exactly what made the second happen.
   */
  it('skips a scene file it cannot parse, and opens the project anyway', async () => {
    const root = await projectWith(['main', 'Boss']);
    await writeFile(join(root, SCENES_DIR, 'Boss.scene.json'), '{ half a file', 'utf8');

    expect((await discoverScenes(root)).scenes.map((scene) => scene.name)).toEqual(['main']);
    expect((await load(root)).sceneId).toBeTruthy();
  });

  /*
   * A hand-written `.scene.json` carries no identity, and a path is not one: it
   * is what its next move breaks, and every reference to it — the start scene,
   * a build profile, the window's URL — would break with it, with nothing to say
   * why. It used to be listed under its path, which hid that; it is not listed
   * now, and the main says so, naming the file.
   */
  it('does not list a scene with no id of its own', async () => {
    const root = await projectWith(['main']);
    await writeFile(join(root, SCENES_DIR, 'Hand.scene.json'), '{ "name": "Hand" }', 'utf8');
    await writeFile(join(root, SCENES_DIR, 'Empty.scene.json'), '{ "id": "" }', 'utf8');
    await writeFile(join(root, SCENES_DIR, 'Number.scene.json'), '{ "id": 7 }', 'utf8');

    expect((await discoverScenes(root)).scenes.map((scene) => scene.name)).toEqual(['main']);
  });

  /*
   * Not listed, and not lost either: each is carried beside the list, with
   * every fault where it sits, for the editor to name when the project opens.
   */
  it('carries each file it did not list, and why, beside the list', async () => {
    const root = await projectWith(['main']);
    await writeFile(join(root, SCENES_DIR, 'Hand.scene.json'), '{ "name": "Hand" }', 'utf8');
    await writeFile(join(root, SCENES_DIR, 'Number.scene.json'), '{ "id": 7 }', 'utf8');
    await writeFile(join(root, SCENES_DIR, 'Boss.scene.json'), '{ half a file', 'utf8');
    await writeFile(join(root, SCENES_DIR, 'List.scene.json'), '[]', 'utf8');

    const { scenes, refusedScenes } = await discoverScenes(root);

    expect(scenes.map((scene) => scene.name)).toEqual(['main']);
    expect(
      refusedScenes.map(({ path, diagnostics }) => [path, diagnostics.map(({ code, path: at }) => `${code} ${at.join('.')}`)]),
    ).toEqual([
      [`${SCENES_DIR}/Boss.scene.json`, ['field.invalid ']],
      [`${SCENES_DIR}/Hand.scene.json`, ['field.missing id']],
      [`${SCENES_DIR}/List.scene.json`, ['field.invalid ']],
      [`${SCENES_DIR}/Number.scene.json`, ['field.invalid id']],
    ]);
    expect((await load(root)).refusedScenes).toEqual(refusedScenes);
  });
});

describe('opening a project whose scenes moved without it', () => {
  it('opens on the first scene when the start scene has been deleted', async () => {
    const root = await projectWith(['Boss', 'main']);
    const { scenes } = await discoverScenes(root);
    // `startScene` names `Boss`, which is also first by path; delete it and the
    // project must fall back rather than refuse.
    await rm(join(root, SCENES_DIR, 'Boss.scene.json'));

    const opened = await load(root);
    expect(opened.sceneId).toBe(assertDefined(scenes[1], 'the scene main').id);
    expect(opened.scenes.map((scene) => scene.name)).toEqual(['main']);
  });

  it('ignores a wanted scene that is no longer on disk', async () => {
    const root = await projectWith(['main']);
    // A window reopening on a URL from before the scene was deleted.
    const opened = await load(root, fixedId('scene', 'an-id-nothing-has'));
    expect(opened.sceneId).toBe(opened.project.startScene);
  });

  it('refuses only when there is no scene at all', async () => {
    const root = await projectWith(['main']);
    await rm(join(root, SCENES_DIR, 'main.scene.json'));
    await expect(load(root)).rejects.toBeInstanceOf(ProjectError);
  });

  it('names the files it could not read when none of them is a scene', async () => {
    const root = await projectWith(['main']);
    await writeFile(join(root, SCENES_DIR, 'main.scene.json'), '<<<<<<< HEAD');
    await expect(load(root)).rejects.toThrow(/^This project has no scenes\.\nscenes\/main\.scene\.json\n./);
  });
});

describe('two files claiming one id', () => {
  /*
   * Duplicating `Boss.scene.json` in the Finder copies its `SceneDoc.id` too,
   * so two files answer to one reference. The first by path order wins it. The
   * other is kept in the list and says who beat it: dropping it would be a file
   * that exists, holds work, and has vanished from the editor with no
   * explanation — much harder to find than a row with a reason next to it.
   */
  async function withDuplicate(): Promise<{ root: string; winner: SceneEntry; loser: SceneEntry }> {
    const root = await projectWith(['Boss']);
    await cp(
      join(root, SCENES_DIR, 'Boss.scene.json'),
      join(root, SCENES_DIR, 'Boss copy.scene.json'),
    );
    const [winner, loser] = (await discoverScenes(root)).scenes;
    return { root, winner: assertDefined(winner, 'the first file'), loser: assertDefined(loser, 'the second') };
  }

  it('keeps both files and says which one lost', async () => {
    const { winner, loser } = await withDuplicate();

    expect([winner.name, loser.name]).toEqual(['Boss copy', 'Boss']);
    // Path order, not the order the file system listed them: `Boss copy` sorts
    // first, so it is the one every reference to that id resolves to.
    expect(winner.shadowedBy).toBeNull();
    expect(loser.shadowedBy).toBe(`${SCENES_DIR}/Boss copy.scene.json`);
    expect(winner.id).toBe(loser.id);
  });

  it('opens the winner when the shared id is asked for', async () => {
    const { root, winner } = await withDuplicate();

    expect((await load(root, winner.id)).scenePath).toBe(`${SCENES_DIR}/Boss copy.scene.json`);
  });
});
