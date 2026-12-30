import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
