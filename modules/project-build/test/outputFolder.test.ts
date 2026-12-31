import { mkdir, mkdtemp, readdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILD_ROOTS, claimOutputFolder, outputFolderProblem } from '../src/backend/folder/outputFolder';

/*
 * The output folder is chosen in a file picker, and nothing stood between the
 * choice and the first `rm`: choosing the project emptied its own `assets/`
 * and `scenes/`, and choosing a site that had an `assets/` emptied that.
 */

/** A home folder with a project in it, both in a temporary directory. */
async function setUp(): Promise<{ root: string; home: string; projectPath: string }> {
  const root = await mkdtemp(join(tmpdir(), 'studio-output-'));
  const home = join(root, 'home');
  const projectPath = join(home, 'Game');
  await mkdir(join(projectPath, 'assets'), { recursive: true });
  await mkdir(join(projectPath, 'scenes'), { recursive: true });
  return { root, home, projectPath };
}

const OWNED = BUILD_ROOTS;

describe('where an export may write', () => {
  it('refuses the project itself, however it is spelled', async () => {
    const { home, projectPath } = await setUp();
    expect(await outputFolderProblem(projectPath, projectPath, home)).toMatch(/project itself/);
    expect(await outputFolderProblem(join(projectPath, 'scenes', '..'), projectPath, home)).toMatch(
      /project itself/,
    );
    // A path is not an answer to "is this the project": a link names it too.
    const link = join(home, 'shortcut');
    await symlink(projectPath, link);
    expect(await outputFolderProblem(link, projectPath, home)).toMatch(/project itself/);
  });

  it("refuses the project's assets/ and scenes/, and folders inside them that do not exist yet", async () => {
    const { home, projectPath } = await setUp();
    expect(await outputFolderProblem(join(projectPath, 'assets', 'build'), projectPath, home)).toMatch(
      /assets\//,
    );
    expect(await outputFolderProblem(join(projectPath, 'scenes'), projectPath, home)).toMatch(
      /scenes\//,
    );
  });

  it('accepts a folder of its own inside the project, as Unity keeps Builds/', async () => {
    const { home, projectPath } = await setUp();
    expect(await outputFolderProblem(join(projectPath, 'Builds', 'web'), projectPath, home)).toBeNull();
  });

  it('refuses the home folder and the top of a disk', async () => {
    const { home, projectPath } = await setUp();
    expect(await outputFolderProblem(home, projectPath, home)).toMatch(/home folder/);
    expect(await outputFolderProblem(parse(tmpdir()).root, projectPath, home)).toMatch(/top of a disk/);
  });
});

describe('what an export may replace', () => {
  it("refuses a folder holding another tool's index.html and Assets/, and leaves it as it was", async () => {
    const { root, home, projectPath } = await setUp();
    const site = join(root, 'site');
    // `Game` rather than `game`: the volumes this runs on mostly ignore case,
    // so it is the folder an export writing `game/` would fill.
    await mkdir(join(site, 'Game'), { recursive: true });
    await writeFile(join(site, 'index.html'), '<h1>My site</h1>', 'utf8');

    await expect(claimOutputFolder(site, projectPath, OWNED, new Set(), home)).rejects.toThrow(
      /Game, index\.html/,
    );
    expect((await readdir(site)).sort()).toEqual(['Game', 'index.html']);
  });

  it("accepts a repository's own files, which an export never touches", async () => {
    const { root, home, projectPath } = await setUp();
    const repository = join(root, 'repository');
    await mkdir(join(repository, '.git'), { recursive: true });
    await writeFile(join(repository, 'README.md'), '# Demo', 'utf8');

    const release = await claimOutputFolder(repository, projectPath, OWNED, new Set(), home);
    release();
  });

  it('accepts a folder an export already filled, in either layout', async () => {
    const { root, home, projectPath } = await setUp();
    const build = join(root, 'build');
    await mkdir(join(build, 'game'), { recursive: true });
    await writeFile(join(build, 'index.html'), '<!doctype html>', 'utf8');
    await writeFile(join(build, 'game', 'build.json'), JSON.stringify({ formatVersion: 7 }), 'utf8');
    (await claimOutputFolder(build, projectPath, OWNED, new Set(), home))();

    // Before format 7 the manifest sat at the top, beside the page: the folder
    // is still one an export filled, and its old files are left as they are.
    const older = join(root, 'older');
    await mkdir(join(older, '_studio'), { recursive: true });
    await writeFile(join(older, 'index.html'), '<!doctype html>', 'utf8');
    await writeFile(join(older, 'build.json'), JSON.stringify({ formatVersion: 6 }), 'utf8');
    (await claimOutputFolder(older, projectPath, OWNED, new Set(), home))();
  });

  it('holds a folder for one export at a time', async () => {
    const { root, home, projectPath } = await setUp();
    const out = join(root, 'out');
    const exporting = new Set<string>();

    const release = await claimOutputFolder(out, projectPath, OWNED, exporting, home);
    await expect(claimOutputFolder(out, projectPath, OWNED, exporting, home)).rejects.toThrow(/already running/);
    release();
    (await claimOutputFolder(out, projectPath, OWNED, exporting, home))();
  });

  it('creates nothing when it refuses', async () => {
    const { home, projectPath } = await setUp();
    await expect(
      claimOutputFolder(join(projectPath, 'assets', 'build'), projectPath, OWNED, new Set(), home),
    ).rejects.toThrow();
    expect(await readdir(join(projectPath, 'assets'))).toEqual([]);
  });
});
