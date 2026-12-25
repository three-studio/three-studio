import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ASSETS_DIR,
  LAUNCH_SNAPSHOT_VERSION,
  assertDefined,
  createMeshEntity,
  decodeScene,
  encodeLaunchSnapshot,
  fixedId,
  insertEntity,
  type ReceivedLaunch,
  unwrap,
  receiveLaunch,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import { held } from '../../core/test/fixtures';
import { launchManifest } from '../src/launch/launchManifest';
import type { ProjectHost } from '../src/host';
import { createProject, type Project } from '../src/project';
import { builtInRegistries, sidecarText } from './registries';

const registries = builtInRegistries();
samples.activate(registries);
const host: ProjectHost = { registries, playerRoots: [], onAssetsChanged: () => undefined };

/*
 * A launch, prepared from what is on screen: the editor's snapshot for the
 * scene, the project's files for everything else. Nothing is saved, and the
 * scene's own file is never touched — that is the whole point of launching
 * from memory.
 */

const SCRIPT = `import { Behaviour } from '@three-studio/runtime';

export default class Spin extends Behaviour {
  onUpdate(): void {}
}
`;

const TEX_BRICK = fixedId('asset', 'tex-brick');
const SLOW = fixedId('asset', 'slow');
const MUTED = { ...samples.tuningOf(null), gain: 0 };

/** A project with a texture and, unless asked otherwise, a script. */
async function project(script: string | null = SCRIPT): Promise<Project> {
  const parent = await mkdtemp(join(tmpdir(), 'studio-launch-'));
  const made = await createProject(host, 'Races', parent);
  const texture = join(made.path, ASSETS_DIR, 'textures', 'brick.png');
  await writeFile(texture, 'x', 'utf8');
  await writeFile(
    `${texture}.meta.json`,
    sidecarText(TEX_BRICK, 'texture'),
    'utf8',
  );
  if (script !== null) {
    await mkdir(join(made.path, ASSETS_DIR, 'scripts'), { recursive: true });
    await writeFile(join(made.path, ASSETS_DIR, 'scripts', 'Spin.ts'), script, 'utf8');
  }
  return made;
}

/**
 * The window's scene as the editor holds it: the scene on disk, with an entity
 * nobody has saved yet. As the main process has it once the window has sent it:
 * written, then read back.
 */
async function snapshot(target: Project): Promise<ReceivedLaunch> {
  const opened = await target.load(null);
  const entry = assertDefined(opened.scenes[0], 'the project’s scene');
  const scene = unwrap(decodeScene(registries, opened.sceneJson), 'Scene file');
  const crate = createMeshEntity('box');
  crate.entity.name = 'Unsaved Crate';
  insertEntity(scene, crate);
  return receiveLaunch(
    registries,
    encodeLaunchSnapshot(registries, {
      version: LAUNCH_SNAPSHOT_VERSION,
      entry: { id: entry.id, name: entry.name, scene },
      libraries: new Map([held(samples.tuningKind, new Map([[SLOW, MUTED]]))]),
      settings: opened.project.settings,
    }),
  );
}

describe('a launch', () => {
  it('serves the scene on screen as the window sent it, though a file on disk claims its id', async () => {
    const target = await project();
    const shown = await snapshot(target);

    const launch = await target.prepareLaunch(shown);

    expect(launch.entryId).toBe(shown.entry.id);
    expect(launch.sceneName).toBe(shown.entry.name);
    expect(launch.entryJson).toBe(shown.entry.sceneJson);
    expect(launch.entryJson).toContain('Unsaved Crate');
    expect(launch.projectPath).toBe(target.path);
    expect(launch.id).toMatch(/^[A-Za-z0-9]+$/);
  });

  it('serves the manifest launchManifest makes, titled with the project’s name', async () => {
    const target = await project();
    const shown = await snapshot(target);

    const launch = await target.prepareLaunch(shown);

    const { scenes } = await target.load(null);
    const expected = launchManifest(registries, {
      received: shown,
      scenes,
      assets: (await target.listAssets()).manifest.assets,
      title: 'Races',
      bundles: new Map([['script', 'scripts.mjs']]),
    });
    expect(launch.manifest).toEqual(expected);
    expect(expected.title).toBe('Races');
    // From the window's memory: the project on disk has no such file.
    expect(launch.manifest.libraries).toEqual({ 'sample.tuning': { slow: { version: 1, material: MUTED } } });
    expect(launch.scenes).toEqual(scenes);
  });

  it('finds every asset but the scripts by id', async () => {
    const target = await project();

    const launch = await target.prepareLaunch(await snapshot(target));

    const scanned = (await target.listAssets()).manifest.assets;
    const script = assertDefined(scanned.find((asset) => asset.kind === 'script'), 'the script');
    expect(launch.assets.get(TEX_BRICK)?.path).toBe(`${ASSETS_DIR}/textures/brick.png`);
    expect(launch.assets.has(script.id)).toBe(false);
    expect([...launch.assets.keys()].sort()).toEqual(
      scanned.filter((asset) => asset.kind !== 'script').map((asset) => asset.id).sort(),
    );
  });

  it('keeps the compiled bundle, and none for a project without scripts', async () => {
    const withScript = await project();
    const without = await project(null);

    const launch = await withScript.prepareLaunch(await snapshot(withScript));
    const bare = await without.prepareLaunch(await snapshot(without));

    // By the path the manifest gives, which is where a device asks for it.
    expect(launch.manifest.bundles).toEqual({ script: 'scripts.mjs' });
    expect([...launch.bundles.keys()]).toEqual(['scripts.mjs']);
    expect(launch.bundles.get('scripts.mjs')).toMatch(/export\s*\{[^}]*\bscripts\b/);
    expect(bare.bundles.size).toBe(0);
    expect(bare.manifest.bundles).toEqual({});
  });

  it('is refused when a script does not compile, in the compiler’s words', async () => {
    const target = await project('export default class Broken {\n');

    await expect(target.prepareLaunch(await snapshot(target))).rejects.toThrow(
      /^Scripts did not compile:\n.*Spin\.ts.*\n?/s,
    );
  });

  it('leaves the scene’s file exactly as it was', async () => {
    const target = await project();
    const file = join(target.path, (await target.load(null)).scenePath);
    const before = await readFile(file);

    await target.prepareLaunch(await snapshot(target));

    expect((await readFile(file)).equals(before)).toBe(true);
  });
});
