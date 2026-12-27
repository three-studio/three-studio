import { fixedId, materialKind, modelKind, type AssetId, type AssetSettings } from '@three-studio/core';
import { describe, expect, it, vi } from 'vitest';
import * as samples from '../../../test/samples/core';
import { AssetCache } from '../src/assets/AssetCache';
import { defineAssetLoader, type AssetLoaderDefinition } from '../src/assets/assetLoader';
import { builtInRegistries } from './registries';

/*
 * The project's one cache of loaded files, on a loader of the test's: a kind
 * registers how it loads, and its values follow the cache's rules — held, idle
 * within a budget, evicted, invalidated — without the cache knowing what they
 * are.
 *
 * What it settles is ownership. Before it, each scene's cache kept every file
 * it ever loaded, Play parsed a second copy of each, and nothing freed a model's
 * textures at all. Now a holder takes a hold and gives it back, and the cache
 * alone decides what to free, and when.
 */

const HORN = fixedId('asset', 'horn');
const BELL = fixedId('asset', 'bell');
const LAMP = fixedId('asset', 'lamp');
const CRATE = fixedId('asset', 'crate');
const STEEL = fixedId('asset', 'steel');

/** More than any value here. */
const ROOMY = 1000;

/** A project of signals, each file its text, a file no one can use, or a read that fails. */
function signalsOf(
  files: Record<string, string | null | Error>,
  idleBudgetBytes: number,
  own: Partial<Pick<AssetLoaderDefinition<string>, 'ahead' | 'idleBudgetBytes' | 'free'>> = {},
) {
  const read: AssetId[] = [];
  /** Of another kind: one whose files something else reads, one whose files nothing does. */
  const others = new Map<AssetId, { create(): AssetSettings }>([
    [CRATE, modelKind],
    [STEEL, materialKind],
  ]);
  const loader = defineAssetLoader<string>({
    id: 'sample.signal',
    load: async ({ assetId }) => {
      read.push(assetId);
      const file = files[assetId] ?? null;
      if (file instanceof Error) throw file;
      return file;
    },
    bytes: (text) => text.length,
    ...own,
  });
  const registries = builtInRegistries();
  samples.activate(registries);
  registries.assetLoaders.register(loader);
  const cache = new AssetCache(registries, {
    resolver: {
      url: (id) => (id in files || others.has(id) ? `asset://${id}` : null),
      settings: (id) => (others.get(id) ?? samples.signalKind).create(),
    },
    idleBudgetBytes,
  });
  /** Holds each in turn, once read, and gives it back. */
  const pass = async (...ids: AssetId[]): Promise<void> => {
    for (const id of ids) {
      const hold = cache.hold(loader, id);
      await hold.value;
      hold.dispose();
    }
  };
  return { cache, loader, read, pass };
}

describe('a kind that registers how it loads', () => {
  it('is read once for two holds, each given the value and giving it back once', async () => {
    const { cache, loader, read } = signalsOf({ horn: 'two short, one long' }, ROOMY);
    const first = cache.hold(loader, HORN);
    const second = cache.hold(loader, HORN);

    const heard: string | null = await first.value;
    expect(heard).toBe('two short, one long');
    expect(await second.value).toBe(heard);
    expect(read).toEqual([HORN]);
    expect(cache.stats).toEqual({ entries: 1, held: 2, idleBytes: 0 });

    first.dispose();
    first.dispose();
    expect(cache.stats).toEqual({ entries: 1, held: 1, idleBytes: 0 });
    second.dispose();
    expect(cache.stats).toEqual({ entries: 1, held: 0, idleBytes: 19 });
  });

  it('is given at once when it is there, and is nothing until then', async () => {
    const { cache, loader } = signalsOf({ horn: 'horn', bell: null }, ROOMY);
    const hold = cache.hold(loader, HORN);
    const unusable = cache.hold(loader, BELL);
    expect(hold.landed).toBeNull();

    await Promise.all([hold.value, unusable.value]);
    expect(hold.landed).toBe('horn');
    expect(cache.hold(loader, HORN).landed).toBe('horn');
    expect(unusable.landed).toBeNull();
  });

  it('stays in the cache`s budget once nothing holds it, the oldest going first', async () => {
    const { cache, loader, read, pass } = signalsOf({ horn: 'horn', bell: 'bell', lamp: 'lamp' }, 8);
    await pass(HORN, BELL, LAMP);

    expect(cache.stats).toEqual({ entries: 2, held: 0, idleBytes: 8 });
    await pass(BELL, HORN);
    expect(read).toEqual([HORN, BELL, LAMP, HORN]);

    // Held, it counts for nothing, and is never the one that goes.
    const held = cache.hold(loader, HORN);
    await pass(BELL, LAMP);
    expect(await cache.hold(loader, HORN).value).toBe('horn');
    expect(read).toEqual([HORN, BELL, LAMP, HORN, LAMP]);
    held.dispose();

    // A lower budget evicts at once: the bell, let go before the lamp.
    expect(cache.stats).toEqual({ entries: 3, held: 1, idleBytes: 8 });
    cache.setIdleBudgetBytes(4);
    expect(cache.stats).toEqual({ entries: 2, held: 1, idleBytes: 4 });
    await pass(LAMP);
    expect(read).toHaveLength(5);
  });

  it('gives back once for a hold disposed twice, and never a newer read of the same file', async () => {
    const { cache, loader, read, pass } = signalsOf({ horn: 'horn' }, 0);
    const kept = cache.hold(loader, HORN);
    const twice = cache.hold(loader, HORN);
    await twice.value;
    twice.dispose();
    twice.dispose();
    expect(cache.stats.held).toBe(1);

    // At a budget of 0 the last release evicts. A hold after it reads afresh,
    // and the evicted entry's holds, disposed again late, leave that one alone.
    kept.dispose();
    expect(cache.stats.entries).toBe(0);
    const fresh = cache.hold(loader, HORN);
    await fresh.value;
    kept.dispose();
    twice.dispose();
    expect(cache.stats).toEqual({ entries: 1, held: 1, idleBytes: 0 });
    fresh.dispose();
    await pass(HORN);
    expect(read).toEqual([HORN, HORN, HORN]);
  });

  it('is idle once it lands with nothing holding it any more, and shared until then', async () => {
    const { cache, loader, read } = signalsOf({ horn: 'horn' }, ROOMY);
    const gone = cache.hold(loader, HORN);
    gone.dispose();
    // Still on its way: nothing to free yet, and a hold now shares the read.
    expect(cache.stats).toEqual({ entries: 1, held: 0, idleBytes: 0 });
    const next = cache.hold(loader, HORN);
    next.dispose();
    expect(await gone.value).toBe('horn');
    expect(cache.stats).toEqual({ entries: 1, held: 0, idleBytes: 4 });
    expect(read).toEqual([HORN]);
  });

  it('keeps what its own budget allows, apart from the cache`s', async () => {
    const files = { horn: 'horn', bell: 'bell', lamp: 'lamp' };
    const kept = signalsOf(files, 0, { idleBudgetBytes: 8 });
    await kept.pass(HORN, BELL, LAMP);
    expect(kept.cache.stats).toEqual({ entries: 2, held: 0, idleBytes: 8 });

    // The cache's is the project's to change, and says nothing of it.
    kept.cache.setIdleBudgetBytes(0);
    expect(kept.cache.stats.entries).toBe(2);

    const none = signalsOf(files, ROOMY, { idleBudgetBytes: 0 });
    await none.pass(HORN, BELL, LAMP);
    expect(none.cache.stats).toEqual({ entries: 0, held: 0, idleBytes: 0 });
  });

  it('keeps the answer that a file cannot be used, without reading it again', async () => {
    const { cache, loader, read } = signalsOf({ horn: null }, ROOMY);
    const hold = cache.hold(loader, HORN);
    expect(await hold.value).toBeNull();
    hold.dispose();

    expect(await cache.hold(loader, HORN).value).toBeNull();
    expect(read).toEqual([HORN]);
  });

  it('says a read that failed, and reads again at the next hold', async () => {
    const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const files: Record<string, string | Error> = { horn: new Error('EBUSY') };
    const { cache, loader, read } = signalsOf(files, ROOMY);
    const hold = cache.hold(loader, HORN);
    expect(await hold.value).toBeNull();
    expect(said.mock.calls.map(([line]) => line)).toEqual(['[assets] could not load horn']);
    expect(cache.stats.entries).toBe(0);
    said.mockRestore();

    files['horn'] = 'horn';
    expect(await cache.hold(loader, HORN).value).toBe('horn');
    // The first hold's: it never had the value, and gives nothing back.
    hold.dispose();
    expect(cache.stats).toEqual({ entries: 1, held: 1, idleBytes: 0 });
    expect(read).toEqual([HORN, HORN]);
  });

  it('is read afresh once invalidated, a value still on its way reaching its holder and kept by none', async () => {
    const files = { horn: 'old', bell: 'old' };
    const { cache, loader, read, pass } = signalsOf(files, ROOMY);
    await pass(BELL);
    const early = cache.hold(loader, HORN);
    cache.invalidate(HORN);
    cache.invalidate(BELL);
    files.horn = 'new';
    files.bell = 'new';

    expect(await cache.hold(loader, HORN).value).toBe('new');
    expect(await cache.hold(loader, BELL).value).toBe('new');
    expect(await early.value).toBe('old');
    early.dispose();
    expect(cache.stats).toEqual({ entries: 2, held: 2, idleBytes: 0 });
    expect(read).toEqual([BELL, HORN, HORN, BELL]);
  });

  it('is freed by its loader, once, at the frame after the cache let it go', async () => {
    const freed: string[] = [];
    const free = (text: string) => void freed.push(text);
    const { cache, loader, pass } = signalsOf({ horn: 'horn', bell: 'bell', lamp: null }, 4, { free });
    // The bell takes the horn's place, and is there still.
    await pass(HORN, BELL);
    expect(freed).toEqual([]);
    cache.beginFrame();
    cache.beginFrame();
    expect(freed).toEqual(['horn']);

    // Asked anew before it had come, and given back: no one's, and freed all the same.
    const early = cache.hold(loader, HORN);
    cache.invalidate(HORN);
    early.dispose();
    await early.value;
    cache.beginFrame();
    expect(freed).toEqual(['horn', 'horn']);

    // With the window there is no frame to wait for; and a file that gave nothing has nothing to free.
    await pass(LAMP);
    const late = cache.hold(loader, HORN);
    cache.dispose();
    await late.value;
    expect(freed).toEqual(['horn', 'horn', 'bell', 'horn']);
  });

  it('is nothing for an asset of another kind, or one the project does not hold', async () => {
    const { cache, loader, read } = signalsOf({}, ROOMY);
    expect(await cache.hold(loader, CRATE).value).toBeNull();
    expect(await cache.hold(loader, HORN).value).toBeNull();
    expect(read).toEqual([]);
    expect(cache.stats.entries).toBe(0);
  });

  it('is preloaded by its kind, held until given back, unless its loader reads it at its first use', async () => {
    const { cache, read } = signalsOf({ horn: 'horn' }, 0);
    const hold = cache.preload(HORN);
    await hold.ready;
    expect(read).toEqual([HORN]);
    expect(cache.stats).toEqual({ entries: 1, held: 1, idleBytes: 0 });
    hold.dispose();
    expect(cache.stats.entries).toBe(0);

    const later = signalsOf({ horn: 'horn' }, 0, { ahead: () => false });
    await later.cache.preload(HORN).ready;
    expect(later.read).toEqual([]);
  });

  it('is preloaded, ready whether it could be read or not, and nothing for a kind no file is read of', async () => {
    const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { cache } = signalsOf({ horn: new Error('EBUSY') }, 0);
    // A scene with one broken file still opens.
    await cache.preload(HORN).ready;
    expect(said).toHaveBeenCalledTimes(1);
    said.mockRestore();

    const none = cache.preload(STEEL);
    await none.ready;
    none.dispose();
    expect(cache.stats).toEqual({ entries: 0, held: 0, idleBytes: 0 });
  });

  it('goes with the cache, held or not', async () => {
    const freed: string[] = [];
    const free = (text: string) => void freed.push(text);
    const { cache, loader, pass } = signalsOf({ horn: 'horn', bell: 'bell' }, ROOMY, { free });
    const hold = cache.hold(loader, HORN);
    await pass(BELL);
    cache.dispose();
    expect(freed.sort()).toEqual(['bell', 'horn']);
    expect(cache.stats).toEqual({ entries: 0, held: 0, idleBytes: 0 });
    hold.dispose();
    expect(cache.stats).toEqual({ entries: 0, held: 0, idleBytes: 0 });
  });
});
