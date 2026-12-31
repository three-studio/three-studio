import { fixedId, type SceneId } from '@three-studio/core';
import type { BuildProfile } from '@three-studio/project-build/core';
import { describe, expect, it } from 'vitest';
import { changed, duplicated, refusalOf, removed, shippedOnce, shownProfile, type ProfilesDraft } from '../src/editor/dialog/profiles';

/* What the dialog does to its profiles, apart from the window that shows them. */

const web: BuildProfile = { id: 'web', name: 'Web', target: 'web', scenes: [fixedId('scene', 'main')], includeAllAssets: true, title: 'Races', basePath: '/' };
const draftOf = (activeId: string, ...profiles: BuildProfile[]): ProfilesDraft => ({ profiles, activeId });
const ids = ({ profiles }: ProfilesDraft) => profiles.map(({ id }) => id);

describe('a profile duplicated', () => {
  it('is a copy of all but its id and its name, after the others, and the one shown', () => {
    const itch = { ...web, id: 'itch', name: 'Itch' };
    const draft = duplicated(draftOf('web', web, itch), {});

    expect(ids(draft)).toEqual(['web', 'itch', 'web-copy-1']);
    expect(shownProfile(draft)).toEqual({ ...web, id: 'web-copy-1', name: 'Web copy' });
  });

  it('takes the first number no profile has: two copies, one deleted, and a third is no second of any', () => {
    const one = duplicated(draftOf('web', web), {});
    const two = duplicated({ ...one, activeId: 'web' }, {});
    expect(ids(two)).toEqual(['web', 'web-copy-1', 'web-copy-2']);

    const left = removed({ ...two, activeId: 'web-copy-1' });
    const again = duplicated({ ...left, activeId: 'web' }, {});

    expect(ids(again)).toEqual(['web', 'web-copy-2', 'web-copy-1']);
    expect(refusalOf(again)).toBeNull();
  });

  it('passes over a number a folder is still remembered under: a deleted profile’s build is not its own to replace', () => {
    expect(ids(duplicated(draftOf('web', web), { 'web-copy-1': '/builds/old' }))).toEqual(['web', 'web-copy-2']);
  });

  it('is nothing when the one shown is not there', () => {
    const draft = draftOf('gone', web);
    expect(duplicated(draft, {})).toBe(draft);
  });
});

describe('a profile deleted', () => {
  const itch = { ...web, id: 'itch' };

  it('leaves the first of the others shown', () => {
    expect(removed(draftOf('web', web, itch))).toEqual(draftOf('itch', itch));
  });

  it('is kept when it is the last: a project with none could not build', () => {
    const draft = draftOf('web', web);
    expect(removed(draft)).toBe(draft);
  });
});

describe('a profile changed', () => {
  it('is the one shown, and no other', () => {
    const itch = { ...web, id: 'itch' };
    expect(changed(draftOf('itch', web, itch), { title: 'On itch' }).profiles).toEqual([web, { ...itch, title: 'On itch' }]);
  });
});

describe('a scene ticked', () => {
  const [attic, boss, main] = [fixedId('scene', 'attic'), fixedId('scene', 'boss'), fixedId('scene', 'main')];
  const from = (...ticked: SceneId[]) => ({ known: [attic, boss, main], ticked, startScene: main });

  it('leaves the game starting on the project’s start scene, wherever the list has it', () => {
    expect(shippedOnce(attic, true, from(main))).toEqual([main, attic]);
    expect(shippedOnce(boss, true, from(main, attic))).toEqual([main, attic, boss]);
    expect(shippedOnce(main, true, from(attic, boss))).toEqual([main, attic, boss]);
  });

  it('starts it on the first of the list once the start scene is not ticked', () => {
    expect(shippedOnce(main, false, from(main, boss, attic))).toEqual([attic, boss]);
    expect(shippedOnce(attic, true, from(boss))).toEqual([attic, boss]);
    expect(shippedOnce(boss, false, from(boss))).toEqual([]);
  });
});

describe('what refuses a save', () => {
  it('is the shown base in its own words, then what the setting would say of the whole table', () => {
    const wrong = { ...web, basePath: '/a?b' };

    expect(refusalOf(draftOf('web', web))).toBeNull();
    expect(refusalOf(draftOf('web', wrong))).toMatch(/^A base URL cannot carry a query/);
    // Of another profile than the one shown: named, since its field is not in view.
    expect(refusalOf(draftOf('itch', wrong, { ...web, id: 'itch' }))).toMatch(/^"Web": A base URL cannot carry a query/);
  });
});
