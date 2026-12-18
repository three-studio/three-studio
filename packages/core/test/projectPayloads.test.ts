import { describe, expect, it } from 'vitest';
import {
  PROJECT_FORMAT_VERSION,
  checked,
  checks,
  createBuildProfiles,
  createPhysicsSettings,
  createRenderingSettings,
  createSceneId,
  decodeOpenProject,
  decodePhysicsSettings,
  decodeProjectContents,
  decodeProjectSummary,
  decodeRefusedFile,
  decodeRenderingSettings,
  decodeSettingsPatch,
  listDecoder,
  RecordReader,
  type Decoded,
  type DecodePath,
  type OpenProject,
  type ProjectContents,
} from '../src/index';

/*
 * What the host hands a window about a project, decoded where it arrives:
 * what core's factories make reads back as itself, and a wrong value is
 * refused at its path. A patch of the settings is whole sections, each read as
 * `project.json` reads it.
 */

const start = createSceneId();

function contents(): ProjectContents {
  return {
    project: {
      version: PROJECT_FORMAT_VERSION,
      name: 'Payloads',
      engineVersion: '0.6.0',
      startScene: start,
      settings: {
        loadingScene: null,
        rendering: createRenderingSettings(),
        physics: createPhysicsSettings(),
        build: createBuildProfiles('Payloads'),
      },
    },
    scenes: [{ id: start, name: 'Main', path: 'scenes/Main.scene.json', shadowedBy: null }],
    refusedScenes: [
      {
        path: 'scenes/Broken.scene.json',
        diagnostics: [{ code: 'field.invalid', message: 'is not JSON (Unexpected end)', path: [] }],
      },
    ],
  };
}

function opened(): OpenProject {
  return {
    ...contents(),
    summary: { name: 'Payloads', path: '/projects/Payloads', lastOpenedAt: 1_700_000_000_000 },
    scenePath: 'scenes/Main.scene.json',
    sceneId: start,
    sceneJson: '{"version":1}',
  };
}

/** The value of a JSON round trip: what crosses IPC is a structured clone, and a clone holds no prototype. */
const crossed = <T>(value: T): unknown => JSON.parse(JSON.stringify(value));

function faults<T>(decoded: Decoded<T>): string[] {
  return decoded.ok ? [] : decoded.diagnostics.map((fault) => `${fault.path.join('.')}: ${fault.message}`);
}

describe('the project payloads', () => {
  it('reads back what the factories make, as itself', () => {
    expect(decodeProjectContents(crossed(contents()))).toEqual({ ok: true, value: contents() });
    expect(decodeOpenProject(crossed(opened()))).toEqual({ ok: true, value: opened() });
    expect(decodeProjectSummary(crossed(opened().summary))).toEqual({ ok: true, value: opened().summary });
    expect(decodeRenderingSettings(createRenderingSettings())).toEqual({ ok: true, value: createRenderingSettings() });
    expect(decodePhysicsSettings(crossed(createPhysicsSettings()))).toEqual({ ok: true, value: createPhysicsSettings() });
  });

  it('refuses a wrong value at its path, from where the payload sits', () => {
    const project = opened();
    const broken = { ...project, scenes: [{ ...project.scenes[0], id: 42 }], sceneJson: null };
    expect(faults(decodeOpenProject(crossed(broken), ['reply']))).toEqual([
      'reply.scenes.0.id: expected a scene id, found 42',
      'reply.sceneJson: expected a string, found null',
    ]);
  });

  it('refuses a project of another format in one line, at its version', () => {
    const project = { ...contents().project, version: PROJECT_FORMAT_VERSION + 1 };
    expect(faults(decodeProjectContents({ ...contents(), project }))).toEqual([
      `project.version: written in format ${PROJECT_FORMAT_VERSION + 1}; this build reads format ${PROJECT_FORMAT_VERSION} and does not convert it`,
    ]);
  });

  it('refuses a refused file whose fault names no code this build knows', () => {
    expect(faults(decodeRefusedFile({ path: 'a', diagnostics: [{ code: 'oops', message: 'm', path: ['x', 0] }] }))).toEqual([
      'diagnostics.0.code: expected one of "format.version", "field.missing", "field.invalid", "field.unexpected", "variant.unknown", "type.version", "key.mismatch", "table.unversioned", "layers.invalid", found "oops"',
    ]);
  });

  it('refuses a key that is none of the payload\'s', () => {
    expect(faults(decodeProjectSummary({ ...opened().summary, evil: true }))).toEqual(['evil: is no field this build reads']);
  });
});

describe('a settings patch', () => {
  const settings = contents().project.settings;

  it('reads the sections it names, whole, and no other', () => {
    const patch = { rendering: settings.rendering, physics: settings.physics, loadingScene: start };
    expect(decodeSettingsPatch(crossed(patch))).toEqual({ ok: true, value: patch });
    expect(decodeSettingsPatch({ build: settings.build })).toEqual({ ok: true, value: { build: settings.build } });
    expect(decodeSettingsPatch({})).toEqual({ ok: true, value: {} });
  });

  it('refuses a key that is no section', () => {
    expect(faults(decodeSettingsPatch({ evil: 'rm -rf', loadingScene: null }))).toEqual(['evil: is no field this build reads']);
  });

  it('refuses a section that is not whole', () => {
    expect(faults(decodeSettingsPatch({ rendering: { shadows: false } }))).toContain('rendering.forceWebGL: is missing');
  });

  it('refuses a profile table that is a string, or empty', () => {
    expect(faults(decodeSettingsPatch({ build: { active: 'web', profiles: 'oops' } }))).toContain(
      'build.profiles: expected an object, found "oops"',
    );
    expect(faults(decodeSettingsPatch({ build: { active: 'web', profiles: {} } }))).toEqual([
      'build.profiles: expected at least one profile, found none',
    ]);
  });

  it('refuses a layer table no editor writes', () => {
    const physics = { ...settings.physics, layers: [] };
    expect(decodeSettingsPatch({ physics }).ok).toBe(false);
  });
});

describe('the decoding kernel', () => {
  it('turns a check into a decoder, refusing at its path', () => {
    const decode = checked(checks.sceneId);
    expect(decode(start, [])).toEqual({ ok: true, value: start });
    expect(faults(decode(3, ['args', 1]))).toEqual(['args.1: expected a scene id, found 3']);
  });

  it('reads a list item by item, every fault at its index', () => {
    const decode = listDecoder(checked(checks.number));
    expect(decode([1, 2], [])).toEqual({ ok: true, value: [1, 2] });
    expect(faults(decode([1, 'a', null], ['list']))).toEqual([
      'list.1: expected a finite number, found "a"',
      'list.2: expected a finite number, found null',
    ]);
    expect(faults(decode('a', ['list']))).toEqual(['list: expected a list, found "a"']);
  });

  it('says whether a record holds a key, without reading it', () => {
    const path: DecodePath = [];
    const reader = new RecordReader({ a: 1 }, path);
    expect([reader.has('a'), reader.has('b'), reader.has('constructor')]).toEqual([true, false, false]);
    expect(faults(reader.done(null))).toEqual(['a: is no field this build reads']);
  });
});
