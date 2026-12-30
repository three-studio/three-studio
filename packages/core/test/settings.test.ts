import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  activateCore,
  buildActiveProfile,
  buildProfiles,
  createCoreRegistries,
  defineSetting,
  fixedId,
  noOverrides,
  readSettings,
  renderingShadows,
  scenesPersistent,
  simulationFixedRate,
  simulationMaxSubsteps,
  withSetting,
  type BuildProfile,
  type Setting,
} from '../src/index';

/*
 * A setting: defined from a field, registered, read by its handle from the
 * overrides a file holds, and written back as overrides — every key the build
 * does not read kept as it was found.
 */

const category = fixedId('settingsCategory', 'test');
const level = defineSetting({
  id: fixedId('setting', 'test.level'),
  scope: 'project',
  category,
  field: { type: 'number', label: 'Level', default: 3, min: 0, max: 10 },
  problem: (value) => (Number.isInteger(value) ? null : 'a level is whole'),
});
const volume = defineSetting({
  id: fixedId('setting', 'test.volume'),
  scope: 'application',
  category,
  field: { type: 'number', label: 'Volume', default: 1 },
});

function registries() {
  const made = createCoreRegistries();
  made.settings.register(level);
  made.settings.register(volume);
  return made;
}

describe('a setting', () => {
  it('is typed by its field', () => {
    expectTypeOf(level).toEqualTypeOf<Setting<number>>();
    expectTypeOf(buildProfiles.default).toEqualTypeOf<BuildProfile[]>();
  });

  it('throws when its field or its problem refuses its default', () => {
    const id = fixedId('setting', 'test.broken');
    expect(() => defineSetting({ id, scope: 'project', category, field: { type: 'enum', label: 'B', default: 'c', options: [{ value: 'a', label: 'A' }] } })).toThrow(/contradicts itself/);
    expect(() =>
      defineSetting({ id, scope: 'project', category, field: { type: 'number', label: 'B', default: 0.5 }, problem: () => 'never' }),
    ).toThrow(/"test.broken" refuses its own default: never/);
  });

  it('decodes by its field, then its problem', () => {
    expect(level.decode(4, ['x'])).toEqual({ ok: true, value: 4 });
    expect(level.decode('4', ['x'])).toMatchObject({ ok: false, diagnostics: [{ code: 'field.invalid', path: ['x'] }] });
    expect(level.decode(4.5, ['x'])).toEqual({ ok: false, diagnostics: [{ code: 'field.invalid', message: 'a level is whole', path: ['x'] }] });
  });
});

describe('the settings a file holds', () => {
  it("reads its scope's ids and leaves every other key unread", () => {
    const { values, refused } = readSettings(
      registries(),
      'project',
      { 'test.level': 7, 'test.volume': 0.5, 'gone.module': { any: 1 } },
      ['settings'],
    );
    expect(refused).toEqual([]);
    expect(values.get(level)).toBe(7);
    expect(values.get(volume)).toBe(1);
  });

  it('refuses a value, naming where it sits', () => {
    const { values, refused } = readSettings(registries(), 'project', { 'test.level': 2.5 }, ['settings']);
    expect(refused).toEqual([{ code: 'field.invalid', message: 'a level is whole', path: ['settings', 'test.level'] }]);
    expect(values.get(level)).toBe(3);
    expect(readSettings(registries(), 'project', [], ['settings']).refused).toMatchObject([{ path: ['settings'] }]);
  });

  it('reads a value by what its setting says of it whole, past its field', () => {
    const core = createCoreRegistries();
    activateCore(core);
    const { refused } = readSettings(core, 'project', { 'project-build.profiles': [] }, []);
    expect(refused).toMatchObject([{ path: ['project-build.profiles'], message: 'expected at least one profile, found none' }]);
  });

  it('reads the fixed step and the build under their owners’ names', () => {
    const core = createCoreRegistries();
    activateCore(core);
    const saved = {
      'simulation.fixedRate': '120',
      'simulation.maxSubsteps': 8,
      'project-build.profiles': [{ ...buildProfiles.default[0], id: 'itch' }],
      'project-build.activeProfile': 'itch',
    };
    const { values, refused } = readSettings(core, 'project', saved, ['settings']);
    expect(refused).toEqual([]);
    expect([values.get(simulationFixedRate), values.get(simulationMaxSubsteps)]).toEqual(['120', 8]);
    expect([values.get(buildProfiles).map(({ id }) => id), values.get(buildActiveProfile)]).toEqual([['itch'], 'itch']);
  });

  it('reads the persistent scenes as scene ids, in order, refusing an item that is none at its index', () => {
    const core = createCoreRegistries();
    activateCore(core);
    const hub = fixedId('scene', 'hub');
    const hud = fixedId('scene', 'hud');
    expect(noOverrides().get(scenesPersistent)).toEqual([]);
    expect(readSettings(core, 'project', { 'scenes.persistent': [hud, hub] }, ['settings']).values.get(scenesPersistent)).toEqual([hud, hub]);
    const { refused } = readSettings(core, 'project', { 'scenes.persistent': [hub, 7] }, ['settings']);
    expect(refused).toMatchObject([{ path: ['settings', 'scenes.persistent', 1] }]);
  });
});

describe('values', () => {
  it('give the default where nothing overrides, and a value back to its own handle alone', () => {
    expect(noOverrides().get(level)).toBe(3);
    const { values } = readSettings(registries(), 'project', { 'test.level': 7 }, []);
    // The same id, defined again: another setting, which the value is not given to.
    const twin = defineSetting({ id: fixedId('setting', 'test.level'), scope: 'project', category, field: { type: 'number', label: 'Twin', default: 9 } });
    expect(values.get(twin)).toBe(9);
  });

  it('take a value through its setting, or say why not', () => {
    const set = noOverrides().set(level, 5);
    expect(set.ok && set.value.get(level)).toBe(5);
    expect(noOverrides().set(level, 'high')).toMatchObject({ ok: false, diagnostics: [{ path: ['test.level'] }] });
  });
});

describe('writing a setting', () => {
  it('removes a default, and keeps every other key in its place', () => {
    const json = { 'gone.module': { any: 1 }, 'test.level': 7, 'rendering.shadows': false };
    expect(withSetting(json, level, 3)).toEqual({ 'gone.module': { any: 1 }, 'rendering.shadows': false });
    expect(Object.keys(withSetting(json, level, 8))).toEqual(['gone.module', 'test.level', 'rendering.shadows']);
    expect(withSetting(json, renderingShadows, true)).toEqual({ 'gone.module': { any: 1 }, 'test.level': 7 });
    // Equal, and another value: a list of records is compared by what it holds.
    expect(withSetting({}, buildProfiles, structuredClone(buildProfiles.default))).toEqual({});
  });
});
