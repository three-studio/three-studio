import { createSceneId, decodeProjectSettings, noOverrides, withSetting } from '@three-studio/core';
import { buildActiveProfile, buildProfiles, type BuildProfile } from '@three-studio/project-build/core';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { builtInRegistries } from './registries';

/* The build's two settings, read as every project setting is: by the registries they are registered in. */

const registries = builtInRegistries();

/** A read of a project's settings, and the place of each fault in it. */
const read = (json: Record<string, unknown>) => decodeProjectSettings(registries, json);
const faults = (json: Record<string, unknown>) => {
  const decoded = read(json);
  return decoded.ok ? [] : decoded.diagnostics.map(({ code, path }) => [code, ...path]);
};

const WEB: BuildProfile = { id: 'web', name: 'A', target: 'web', scenes: [], includeAllAssets: false, title: '', basePath: '' };

describe('the build profiles', () => {
  it('are typed by their field, one for the web until a project saves its own', () => {
    expectTypeOf(buildProfiles.default).toEqualTypeOf<BuildProfile[]>();
    expect(noOverrides().get(buildProfiles).map(({ id }) => id)).toEqual([noOverrides().get(buildActiveProfile)]);
    // Equal, and another value: a list of records is compared by what it holds.
    expect(withSetting({}, buildProfiles, structuredClone(buildProfiles.default))).toEqual({});
  });

  it('refuse a field of one that does not read, naming where it sits', () => {
    const profiles = [...buildProfiles.default, { ...buildProfiles.default[0], id: 'itch', name: 7, solid: true }];

    expect(faults({ [buildProfiles.id]: profiles })).toEqual([
      ['field.invalid', 'settings', 'project-build.profiles', 1, 'name'],
      ['field.unexpected', 'settings', 'project-build.profiles', 1, 'solid'],
    ]);
  });

  it.each([
    ['none', []],
    ['two of one id', [WEB, { ...WEB, name: 'B' }]],
    ['a base with a query', [{ ...WEB, basePath: '/a?b' }]],
  ])('refuse %s', (_what, profiles) => {
    expect(faults({ [buildProfiles.id]: profiles })).toEqual([['field.invalid', 'settings', 'project-build.profiles']]);
  });

  it('read one of their author’s, its scenes by id, and which is active', () => {
    const itch: BuildProfile = { id: 'itch', name: 'Itch', target: 'web', scenes: [createSceneId()], includeAllAssets: true, title: 'My Game', basePath: '/games/demo/' };
    const decoded = read({ [buildProfiles.id]: [WEB, itch], [buildActiveProfile.id]: 'itch' });

    expect(decoded.ok && [decoded.value.get(buildProfiles), decoded.value.get(buildActiveProfile)]).toEqual([[WEB, itch], 'itch']);
  });
});
