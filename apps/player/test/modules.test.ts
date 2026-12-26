import { describe, expect, it } from 'vitest';
import { loadModules, type GameModule } from '../src/modules';

/*
 * The modules a game runs on, loaded before anything of it is read: its build
 * names them, and a page that cannot load one stops there and names it. A game
 * that went on without its physics would be a level whose floor holds nobody.
 */

/** A module that writes down what is asked of it: `sparks core?` as a part is asked for, `sparks core` as it is activated. */
const written = (said: string[], id: string): GameModule => {
  const part = (name: string) => async () => {
    said.push(`${id} ${name}?`);
    await Promise.resolve();
    return () => void said.push(`${id} ${name}`);
  };
  return { id, core: part('core'), runtime: part('runtime') };
};

const refusal = async (loading: () => Promise<unknown>): Promise<string> => {
  try {
    await loading();
    return '';
  } catch (reason) {
    return reason instanceof Error ? reason.message : String(reason);
  }
};

describe('the modules of a game', () => {
  it('are those its build names, asked for all at once and given in the player’s order', async () => {
    const said: string[] = [];
    const table = ['trails', 'sparks', 'flares'].map((id) => written(said, id));

    const loading = loadModules(table, ['flares', 'trails']);
    expect(said).toEqual(['trails core?', 'trails runtime?', 'flares core?', 'flares runtime?']);

    said.length = 0;
    for (const { core, runtime } of await loading) for (const activate of [core, runtime]) activate(Object.create(null));
    expect(said).toEqual(['trails core', 'trails runtime', 'flares core', 'flares runtime']);
  });

  it('are all the player has where the build names none: a device runs what Play does', async () => {
    const table = ['trails', 'sparks'].map((id) => written([], id));

    expect(await loadModules(table, null)).toHaveLength(2);
    expect(await loadModules(table, [])).toEqual([]);
  });

  it('are named when the player has none of that name', async () => {
    const said: string[] = [];

    expect(await refusal(() => loadModules([written(said, 'trails')], ['trails', 'sparks', 'flares']))).toBe(
      'This game runs on sparks, flares, which its player does not have: export it again.',
    );
    expect(said).toEqual([]);
  });

  it('are named when a file of theirs does not load', async () => {
    const sparks: GameModule = { ...written([], 'sparks'), runtime: () => Promise.reject(new Error('404 (sparks.runtime.1a2b3c4d.js)')) };

    expect(await refusal(() => loadModules([written([], 'trails'), sparks], null))).toBe(
      "The game's sparks module did not load: 404 (sparks.runtime.1a2b3c4d.js)",
    );
  });
});
