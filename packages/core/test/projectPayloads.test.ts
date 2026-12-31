import { describe, expect, it } from 'vitest';
import { PROJECT_FORMAT_VERSION } from '../src/constants';
import { RecordReader, checked, checks, decodeRefusedFile, listDecoder, type DecodePath, type Decoded } from '../src/decoded';
import { createSceneId } from '../src/ids';
import {
  decodeOpenProject,
  decodeProjectContents,
  decodeProjectSummary,
  type OpenProject,
  type ProjectContents,
} from '../src/project/schema';
import { decodeSettingsJson } from '../src/settings/values';

/*
 * What the host hands a window about a project, decoded where it arrives:
 * what core's factories make reads back as itself, and a wrong value is
 * refused at its path. A change of the settings is an object of JSON values,
 * each read by its setting where the registries are.
 */

const start = createSceneId();

function contents(): ProjectContents {
  return {
    project: {
      version: PROJECT_FORMAT_VERSION,
      name: 'Payloads',
      engineVersion: '0.6.0',
      startScene: start,
      settings: {},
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
      `project.version: written in format ${PROJECT_FORMAT_VERSION + 1}; this version reads format ${PROJECT_FORMAT_VERSION} and does not convert it`,
    ]);
  });

  it('refuses a refused file whose fault names no code this build knows', () => {
    expect(faults(decodeRefusedFile({ path: 'a', diagnostics: [{ code: 'oops', message: 'm', path: ['x', 0] }] }))).toEqual([
      'diagnostics.0.code: expected one of "format.version", "field.missing", "field.invalid", "field.unexpected", "variant.unknown", "type.version", "key.mismatch", "table.unversioned", found "oops"',
    ]);
  });

  it('refuses a key that is none of the payload\'s', () => {
    expect(faults(decodeProjectSummary({ ...opened().summary, evil: true }))).toEqual(['evil: is no field this version reads']);
  });
});

describe('a settings change', () => {
  it('reads an object of JSON values, nested or not, as it is', () => {
    const change = { 'scenes.loading': start, 'weather.wind': [0, -3, 0], 'probe.marks': [{ a: null, b: 'x' }] };
    expect(decodeSettingsJson(crossed(change), [])).toEqual({ ok: true, value: change });
    expect(decodeSettingsJson({}, [])).toEqual({ ok: true, value: {} });
  });

  it('refuses what is no object, and each value JSON cannot hold, where it sits', () => {
    expect(faults(decodeSettingsJson([], ['change']))).toEqual(['change: expected an object of settings, found []']);
    expect(faults(decodeSettingsJson({ a: Number.NaN, b: [1, () => 1], c: true }, []))).toEqual([
      'a: expected a JSON value, found NaN',
      'b: expected a JSON value, found [1,null]',
    ]);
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
    expect(faults(reader.done(null))).toEqual(['a: is no field this version reads']);
  });
});
