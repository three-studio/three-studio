import { noOverrides, type AssetKind } from '@three-studio/core';
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { sceneWith } from '../../core/test/fixtures';
import { AssetCache } from '../src/assets/AssetCache';
import { NULL_ASSET_RESOLVER } from '../src/assets/AssetResolver';
import { loadBundles } from '../src/assets/bundleLoader';
import { Game } from '../src/game/Game';
import type { RuntimeRegistries } from '../src/registries';
import { StudioTime } from '../src/time/StudioTime';
import { sampledRegistries } from './registries';
import { standInForTheBrowser, takeTheBrowserBack } from './worldRig';

/*
 * A kind whose assets ship as one file is loaded by its own part, whichever page
 * runs the game, and what comes of it is handed to the game under the kind's id:
 * the page names no kind, and knows nothing of what it hands over.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

const FILES = { 'sample.signal': 'signals.1a2b.txt', 'sample.tuning': 'tunings.3c4d.txt' };
const at = (path: string): string => `https://games.example/game/${path}`;

/** The first frame of a game handed these bundles. */
async function played(registries: RuntimeRegistries, bundles?: ReadonlyMap<AssetKind, unknown>): Promise<Game> {
  const game = new Game({
    time: new StudioTime(),
    source: { read: () => Promise.reject(new Error('it has one scene')) },
    registries,
    bundles,
    assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
    settings: noOverrides(),
  });
  onTestFinished(() => game.dispose());
  await game.start('Entry', sceneWith([]));
  game.update(1 / 60);
  return game;
}

describe('the bundles of a build', () => {
  it('are loaded all at once, each by its kind’s loader, and reach what runs in the game by their kind', async () => {
    const registries = sampledRegistries();
    let askedForBoth = (): void => {};
    const both = new Promise<void>((resolve) => (askedForBoth = resolve));
    registries.bundleLoaders.register({
      id: 'sample.signal',
      load: async (url) => {
        await both;
        return `signals of ${url}`;
      },
    });
    registries.bundleLoaders.register({
      id: 'sample.tuning',
      load: async (url) => {
        askedForBoth();
        return `tunings of ${url}`;
      },
    });

    const game = await played(registries, await loadBundles(registries, FILES, at));

    expect(game.world?.bundles.get('sample.signal')).toBe('signals of https://games.example/game/signals.1a2b.txt');
    expect(game.world?.bundles.get('sample.tuning')).toBe('tunings of https://games.example/game/tunings.3c4d.txt');
  });

  it('leave the game running without one that fails, said by its kind’s name', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => said.mockRestore());
    const registries = sampledRegistries();
    const cause = new Error('404');
    registries.bundleLoaders.register({ id: 'sample.signal', load: () => Promise.reject(cause) });
    registries.bundleLoaders.register({ id: 'sample.tuning', load: () => Promise.resolve('tunings') });

    const game = await played(registries, await loadBundles(registries, FILES, at));

    expect([...(game.world?.bundles ?? [])]).toEqual([['sample.tuning', 'tunings']]);
    expect(said.mock.calls).toEqual([['[studio] The game\'s Signal bundle did not load, and it runs without it:', cause]]);
  });

  it('stop a game whose player has nothing to load one: the module of its kind is not there', async () => {
    const registries = sampledRegistries();
    registries.bundleLoaders.register({ id: 'sample.signal', load: () => Promise.resolve('signals') });

    await expect(loadBundles(registries, { 'sample.signal': 'signals.1a2b.txt', sparks: 'sparks.5e6f.txt' }, at)).rejects.toThrow(
      'No module of this game loads its sparks bundle: export it again.',
    );
  });
});

describe('a game given no bundles', () => {
  it('has none for what runs in it to find', async () => {
    expect((await played(sampledRegistries())).world?.bundles.size).toBe(0);
  });
});
