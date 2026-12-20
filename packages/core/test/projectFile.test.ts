import { describe, expect, it } from 'vitest';
import {
  MAX_COLLISION_LAYERS,
  PROJECT_FORMAT_VERSION,
  activateCore,
  buildProfiles,
  createCoreRegistries,
  createDefaultLayer,
  createSceneId,
  decodeProjectFile,
  decodeProjectSettings,
  isRecord,
  physicsLayers,
  renderingShadows,
  scenesLoading,
  versionRefusal,
  withSetting,
  type Decoded,
  type ProjectFile,
} from '../src/index';

/*
 * `project.json`, decoded where it is read: every field the interface names,
 * of the kind it names, and nothing else; its settings an object of JSON
 * values, each then read by its registered setting. A project of another
 * format is refused whole, in one line, before anything else in it is read; a
 * field that is missing, mistyped or unknown is refused where it sits, and so
 * is a setting's value its setting refuses. Nothing is filled in and nothing is
 * converted: until 1.0.0 a format that moves is a project the branch refuses,
 * with words saying so.
 */

const registries = createCoreRegistries();
activateCore(registries);

const start = createSceneId();

/** A project as `createProject` writes it: every setting at its default. */
function created(): ProjectFile {
  return {
    version: PROJECT_FORMAT_VERSION,
    name: 'Decoded',
    engineVersion: '0.6.0',
    startScene: start,
    settings: {},
  };
}

/** `created()` with the record at `path`'s parent changed by `change`, handed the last key. */
function edited(path: readonly string[], change: (record: Record<string, unknown>, key: string) => void): unknown {
  const copy: unknown = structuredClone(created());
  let record = copy;
  for (const key of path.slice(0, -1)) record = isRecord(record) ? record[key] : undefined;
  const last = path.at(-1);
  if (!isRecord(record) || last === undefined) throw new Error(`no record holds ${path.join('.')}`);
  change(record, last);
  return copy;
}

/** The code and the path of each fault. */
function faults(decoded: Decoded<unknown>): (string | number)[][] {
  return decoded.ok ? [] : decoded.diagnostics.map(({ code, path }) => [code, ...path]);
}

describe('a project file', () => {
  it('decodes, as `createProject` writes it, equal to what was written', () => {
    expect(decodeProjectFile(created())).toEqual({ ok: true, value: created() });
    expect(decodeProjectFile(JSON.parse(JSON.stringify(created())))).toEqual({ ok: true, value: created() });
  });

  it('decodes overrides by id, and keeps one this build does not register as found', () => {
    const project = created();
    const loading = createSceneId();
    const json = { 'scenes.loading': loading, 'rendering.shadows': false, 'modules.weather.wind': { speed: 3, gusts: [1, 2] } };
    const file = { ...project, settings: json };

    const decoded = decodeProjectFile(structuredClone(file));
    expect(decoded).toEqual({ ok: true, value: file });
    if (!decoded.ok) return;
    const settings = decodeProjectSettings(registries, decoded.value.settings);
    expect(settings.ok && settings.value.get(scenesLoading)).toBe(loading);
    expect(settings.ok && settings.value.get(renderingShadows)).toBe(false);
    // Written back as found, byte for byte, around a setting changed beside it.
    const written = withSetting(decoded.value.settings, renderingShadows, true);
    expect(JSON.stringify(written)).toBe(JSON.stringify({ 'scenes.loading': loading, 'modules.weather.wind': { speed: 3, gusts: [1, 2] } }));
  });

  it.each([
    [['name']],
    [['engineVersion']],
    [['startScene']],
    [['settings']],
  ])('refuses a project missing %j, there and nowhere else', (path) => {
    const decoded = decodeProjectFile(edited(path, (record, key) => delete record[key]));

    expect(faults(decoded)).toEqual([['field.missing', ...path]]);
  });

  it.each([
    [['name'], 3],
    [['engineVersion'], null],
    [['startScene'], ''],
    [['startScene'], 7],
    [['settings'], []],
    [['settings'], 'none'],
    // A value JSON cannot write back as it was read.
    [['settings', 'rendering.exposure'], Number.NaN],
  ])('refuses %j holding %j, where it sits', (path, value) => {
    const decoded = decodeProjectFile(edited(path, (record, key) => (record[key] = value)));

    expect(faults(decoded)).toEqual([['field.invalid', ...path]]);
  });

  it.each([
    // The list of scenes this file held until format 2: the directory is the list now.
    [['scenes'], [{ id: 'a', name: 'main', path: 'scenes/main.scene.json' }]],
  ])('refuses %j, which is no field this build reads', (path, value) => {
    const decoded = decodeProjectFile(edited(path, (record, key) => (record[key] = value)));

    expect(faults(decoded)).toEqual([['field.unexpected', ...path]]);
  });

  it('collects every fault at once', () => {
    const decoded = decodeProjectFile({ ...created(), name: 3, settings: { 'rendering.exposure': Infinity }, extra: 1 });

    expect(faults(decoded)).toEqual([
      ['field.invalid', 'name'],
      ['field.invalid', 'settings', 'rendering.exposure'],
      ['field.unexpected', 'extra'],
    ]);
  });

  it.each([[[]], ['project'], [null]])('refuses %j, which is no project at all', (value) => {
    expect(faults(decodeProjectFile(value))).toEqual([['field.invalid']]);
  });
});

describe('a project of another format', () => {
  it.each([[PROJECT_FORMAT_VERSION - 1], [PROJECT_FORMAT_VERSION + 1], ['3'], [undefined]])(
    'is refused at version %j, in one diagnostic and nothing else',
    (version) => {
      const decoded = decodeProjectFile({ ...created(), version, name: 3, settings: 'none' });

      expect(decoded).toEqual(versionRefusal(version, PROJECT_FORMAT_VERSION));
    },
  );

  it('is any but 4, this build\'s own', () => {
    expect(PROJECT_FORMAT_VERSION).toBe(4);
    expect(decodeProjectFile({ ...created(), version: 3 })).toEqual(versionRefusal(3, 4));
  });
});

describe('a project\'s settings, read by their registered settings', () => {
  const read = (json: Record<string, unknown>) => decodeProjectSettings(registries, json);

  it('refuses a value its setting refuses, naming where it sits', () => {
    const table = [createDefaultLayer(), { id: 'ghost', name: 7, ignores: [], solid: true }];

    expect(faults(read({ 'physics.layers': table }))).toEqual([
      ['field.invalid', 'settings', 'physics.layers', 1, 'name'],
      ['field.unexpected', 'settings', 'physics.layers', 1, 'solid'],
    ]);
    expect(faults(read({ 'scenes.loading': '' }))).toEqual([['field.invalid', 'settings', 'scenes.loading']]);
    expect(faults(read({ 'rendering.shadowMapSize': 2048 }))).toEqual([['field.invalid', 'settings', 'rendering.shadowMapSize']]);
  });

  it('reads the layers as the editor writes them', () => {
    const table = [createDefaultLayer(), { id: 'ghost', name: 'Ghost', ignores: ['default'] }];
    const decoded = read({ 'physics.layers': table });

    expect(decoded.ok && decoded.value.get(physicsLayers)).toEqual(table);
  });

  it.each([
    ['without Default first', [{ id: 'ghost', name: 'Ghost', ignores: [] }, createDefaultLayer()]],
    [
      `of ${MAX_COLLISION_LAYERS + 1}`,
      [createDefaultLayer(), ...Array.from({ length: MAX_COLLISION_LAYERS }, (_, index) => ({ id: `l${index}`, name: `L${index}`, ignores: [] }))],
    ],
    ['with a repeated id', [createDefaultLayer(), { id: 'ghost', name: 'Ghost', ignores: [] }, { id: 'ghost', name: 'Ghost 2', ignores: [] }]],
    ['with an empty id', [createDefaultLayer(), { id: '', name: 'Nobody', ignores: [] }]],
    ['ignoring a layer it lacks', [{ ...createDefaultLayer(), ignores: ['ghost'] }]],
    ['with two layers of one name', [createDefaultLayer(), { id: 'a', name: 'Ghost', ignores: [] }, { id: 'b', name: 'Ghost', ignores: [] }]],
    ['empty', []],
  ])('refuses a table of layers %s, as one fault of the table', (_what, table) => {
    expect(read({ 'physics.layers': table })).toEqual({
      ok: false,
      diagnostics: [{ code: 'field.invalid', message: expect.any(String), path: ['settings', 'physics.layers'] }],
    });
  });

  it.each([
    ['none', []],
    ['two of one id', [{ id: 'web', name: 'A', target: 'web', scenes: [], includeAllAssets: false, title: '', basePath: '' }, { id: 'web', name: 'B', target: 'web', scenes: [], includeAllAssets: false, title: '', basePath: '' }]],
    ['a base with a query', [{ id: 'web', name: 'A', target: 'web', scenes: [], includeAllAssets: false, title: '', basePath: '/a?b' }]],
  ])('refuses build profiles holding %s', (_what, profiles) => {
    expect(faults(read({ 'build.profiles': profiles }))).toEqual([['field.invalid', 'settings', 'build.profiles']]);
  });

  it('reads a profile of its own, its scenes by id', () => {
    const scene = createSceneId();
    const profiles = [...buildProfiles.default, { id: 'itch', name: 'Itch', target: 'web', scenes: [scene], includeAllAssets: true, title: 'My Game', basePath: '/games/demo/' }];
    const decoded = read({ 'build.profiles': profiles, 'build.activeProfile': 'itch' });

    expect(decoded.ok && decoded.value.get(buildProfiles)).toEqual(profiles);
  });
});
