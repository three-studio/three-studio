import { describe, expect, it } from 'vitest';
import { modulesUsed } from '../src/build/playerModules';
import type { PlayerModule } from '../src/game/playerModule';

/*
 * A game carries the modules it uses, and its report says what asked for each.
 * One left out by mistake is a game that runs in Play and not where it is
 * played, so what only a script may ask for counts.
 */

const moduleOf = (id: string, brings: Partial<PlayerModule> = {}): PlayerModule => ({
  id,
  needs: [],
  files: [],
  later: [],
  types: [],
  kinds: [],
  members: [],
  ...brings,
});

/** As a player lists its own: one after those it needs. */
const TABLE = [
  moduleOf('trails', { types: ['trail', 'inkTrail'], kinds: ['ink'], members: ['trail', 'trails'] }),
  moduleOf('sparks', { needs: ['trails'], types: ['spark'] }),
  moduleOf('echoes', { types: ['echo'] }),
  moduleOf('flares', { needs: ['sparks'], types: ['flare'] }),
];

const usedBy = ({ types = [], kinds = [], texts = [] }: { types?: string[]; kinds?: string[]; texts?: string[] }) =>
  modulesUsed(TABLE, { types: new Set(types), kinds: new Set(kinds), texts });

describe('the modules a game uses', () => {
  it('are none where nothing asks for one', () => {
    expect(usedBy({ types: ['box'], kinds: ['texture'], texts: ['this.transform.position.set(0, 1, 0);'] })).toEqual([]);
  });

  it('are those of the components it holds, and of the assets it ships', () => {
    expect(usedBy({ types: ['box', 'inkTrail', 'echo'] })).toEqual([
      { id: 'trails', because: 'a scene or a prefab holds an inkTrail' },
      { id: 'echoes', because: 'a scene or a prefab holds an echo' },
    ]);
    expect(usedBy({ kinds: ['texture', 'ink'] })).toEqual([{ id: 'trails', because: 'an ink asset ships' }]);
  });

  it('are those these need, one through another, and each says its own reason first', () => {
    expect(usedBy({ types: ['flare'] })).toEqual([
      { id: 'trails', because: 'sparks needs it' },
      { id: 'sparks', because: 'flares needs it' },
      { id: 'flares', because: 'a scene or a prefab holds a flare' },
    ]);
    expect(usedBy({ types: ['flare', 'trail'] })[0]).toEqual({ id: 'trails', because: 'a scene or a prefab holds a trail' });
  });

  it.each([
    ['this.world.spawn().addComponent("echo");', 'a script names "echo"'],
    ["const held = this.getComponent('echo');", 'a script names "echo"'],
    ['const held = this.getComponent(`echo`);', 'a script names "echo"'],
    // A script that works out which of two it wants still writes both.
    ['this.getComponent(this.loud ? "echo" : "box");', 'a script names "echo"'],
  ])('are those a script names a type of, in quotes: %s', (code, because) => {
    expect(usedBy({ texts: ['let first;', `var Speaker = class {\n  onStart() {\n    ${code}\n  }\n};`] })).toEqual([{ id: 'echoes', because }]);
  });

  it.each([
    'this.trails.clear();',
    'if (this.trails?.length) return;',
    'const { transform, trails } = this;',
    'const { trails: left, transform } = this;',
    // A line that begins by a star is not always a comment's.
    '*left() { yield* this.trails; }',
  ])('are those a script reads a member of, on `this`: %s', (code) => {
    expect(usedBy({ texts: [code] })).toEqual([{ id: 'trails', because: 'a script reads this.trails' }]);
  });

  it.each([
    // esbuild keeps the comments of a class's body.
    '  // this.trails.clear(); this.getComponent("echo");',
    '  /** Leaves this.trails as an "echo" does. */',
    '  /*\n   this.trails.clear();\n   this.getComponent("echo");\n   */',
    'this.trailsLeft = echo + "echoes" + road.trails;',
    'const { trails } = road;',
  ])('are not those a comment names, nor a word that only looks like it: %s', (code) => {
    expect(usedBy({ texts: [code] })).toEqual([]);
  });
});
