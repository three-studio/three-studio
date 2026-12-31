import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findPlayer, findPrebuilt, type Prebuilt } from '../src/game/prebuilt';

/*
 * Where the app finds what `npm run build:web` made: the player, and what a
 * module builds for itself. Packaged, each sits in the app's resources; in
 * development, in the workspace, found by walking up from wherever the app runs.
 */

/** What a module builds: a page's script, beside the player's build. */
const CLIENT: Prebuilt = {
  packaged: 'client',
  workspace: join('apps', 'player', 'dist-client'),
  marker: 'client.js',
  missing: 'The client has not been built.',
};

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'prebuilt-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function touch(path: string): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, '', 'utf8');
}

describe('packaged', () => {
  it('finds each one in the app’s resources', async () => {
    await touch(join(root, 'client', 'client.js'));
    await touch(join(root, 'player', 'index.html'));

    expect(await findPrebuilt([root], CLIENT)).toBe(join(root, 'client'));
    expect(await findPlayer([root])).toBe(join(root, 'player'));
  });
});

describe('in the workspace', () => {
  it('finds the client by walking up from the app', async () => {
    await touch(join(root, 'apps', 'player', 'dist-client', 'client.js'));
    const app = join(root, 'apps', 'desktop', 'out', 'main');
    await mkdir(app, { recursive: true });

    expect(await findPrebuilt([app], CLIENT)).toBe(join(root, 'apps', 'player', 'dist-client'));
  });

  it('never takes one’s folder for the other’s', async () => {
    await touch(join(root, 'apps', 'player', 'dist', 'index.html'));
    await touch(join(root, 'apps', 'player', 'dist', 'client.js'));
    await touch(join(root, 'apps', 'player', 'dist-client', 'index.html'));
    const app = join(root, 'apps', 'desktop', 'out', 'main');
    await mkdir(app, { recursive: true });

    await expect(findPrebuilt([app], CLIENT)).rejects.toThrow('The client has not been built.');
    expect(await findPlayer([app])).toBe(join(root, 'apps', 'player', 'dist'));
  });
});

describe('in the package that builds it', () => {
  it('finds it beside the package’s manifest, wherever in its `dist/` the file that asks is', async () => {
    const own = join(root, 'node_modules', '@studio', 'sparks');
    await touch(join(own, 'package.json'));
    await touch(join(own, 'dist', 'client.js'));
    const asking = (...below: string[]): Prebuilt => ({ ...CLIENT, askedFrom: pathToFileURL(join(own, 'dist', ...below)).href });

    expect(await findPrebuilt([], asking('backend', 'index.js'))).toBe(join(own, 'dist'));
    expect(await findPrebuilt([root], asking('chunks', 'server-1a2b.js'))).toBe(join(own, 'dist'));
    // In the folder an app would ship it in, when the package holds more than that.
    await touch(join(own, 'dist', 'client', 'client.js'));
    expect(await findPrebuilt([], asking('backend', 'index.js'))).toBe(join(own, 'dist', 'client'));
    // What the app ships comes first.
    await touch(join(root, 'client', 'client.js'));
    expect(await findPrebuilt([root], asking('backend', 'index.js'))).toBe(join(root, 'client'));
  });

  it('is not looked for from its sources, which a workspace runs beside whatever it last built', async () => {
    await touch(join(root, 'package.json'));
    await touch(join(root, 'dist', 'client.js'));

    const askedFrom = pathToFileURL(join(root, 'src', 'backend', 'server.ts')).href;
    await expect(findPrebuilt([], { ...CLIENT, askedFrom })).rejects.toThrow('The client has not been built.');
  });

  it('looks no further than that package', async () => {
    await touch(join(root, 'dist', 'client.js'));
    await touch(join(root, 'package.json'));
    await touch(join(root, 'inner', 'package.json'));

    const askedFrom = pathToFileURL(join(root, 'inner', 'dist', 'server.js')).href;
    await expect(findPrebuilt([], { ...CLIENT, askedFrom })).rejects.toThrow('The client has not been built.');
  });
});

describe('nothing built', () => {
  it('says what whoever looks for it says', async () => {
    await expect(findPrebuilt([root], CLIENT)).rejects.toThrow(
      'The client has not been built.',
    );
  });

  it('says which command builds the player', async () => {
    await expect(findPlayer([root])).rejects.toThrow('The web player has not been built.');
  });
});
