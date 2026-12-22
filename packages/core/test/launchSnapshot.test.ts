import {
  LAUNCH_SNAPSHOT_VERSION,
  MATERIAL_ASSET_VERSION,
  PREFAB_FORMAT_VERSION,
  createDefaultLayer,
  createMaterial,
  createPhysicsMaterial,
  createEntity,
  createPrefabDoc,
  createStarterScene,
  decodeLaunchSnapshotJson,
  decodeLibraries,
  encodeLaunchSnapshot,
  decodeScene,
  receiveLaunch,
  fixedId,
  materialKind,
  physicsMaterialKind,
  prefabKind,
  serializeScene,
  type Decoded,
  type LaunchSnapshot,
  type PrefabDoc,
  unwrap,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { held } from './fixtures';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();

/*
 * The snapshot a device launch sends, checked where it arrives in the main
 * process. It is whatever the renderer sent — a project's own script can call
 * the bridge — and it becomes the files a phone downloads, so every value below
 * that is not a factory's is deliberately wrong.
 *
 * It crosses as the window writes it: the entry scene and each document are
 * text, since one may hold Maps and Electron does not promise a Map survives its
 * bridge. Play keeps its documents in memory and encodes nothing.
 */

const STONE = fixedId('asset', 'stone');
const ICE = fixedId('asset', 'ice');
const CRATE = fixedId('asset', 'crate');

/** A crate whose one entity is its root, under ids that are the same at every call. */
function crate(): PrefabDoc {
  const root = createEntity('Crate').entity;
  root.id = fixedId('entity', 'root');
  return { ...createPrefabDoc('Crate', [root], root.id), id: CRATE };
}

function snapshot(): LaunchSnapshot {
  return {
    version: LAUNCH_SNAPSHOT_VERSION,
    entry: { id: fixedId('scene', 'scene-1'), name: 'Level', scene: createStarterScene() },
    libraries: new Map([
      held(materialKind, new Map([[STONE, createMaterial('#777777')]])),
      held(physicsMaterialKind, new Map([[ICE, { ...createPhysicsMaterial(), friction: 0, frictionCombine: 'min' }]])),
      // Under the id it is filed by, as a prefab read from a library always is.
      held(prefabKind, new Map([[CRATE, crate()]])),
    ]),
    settings: {
      'rendering.exposure': 1.5,
      'physics.gravity': [0, -3, 0],
      'physics.layers': [createDefaultLayer(), { id: 'player', name: 'Player', ignores: ['default'] }],
      'scenes.loading': fixedId('scene', 'loading'),
    },
  };
}

/** The snapshot as the window sends it. */
const sent = () => encodeLaunchSnapshot(registries, snapshot());

describe('a launch snapshot, as it is sent', () => {
  it('carries its entry scene as text, and each document, by kind, and its settings as they are', () => {
    const original = snapshot();

    const wire = encodeLaunchSnapshot(registries, original);

    expect(wire.version).toBe(LAUNCH_SNAPSHOT_VERSION);
    expect(wire.entry).toEqual({ id: 'scene-1', name: 'Level', sceneJson: expect.any(String) });
    // A message, not a file: what the main process reads back from it is the
    // scene that was sent.
    expect(serializeScene(registries, unwrap(decodeScene(registries, wire.entry.sceneJson), 'Scene file'))).toBe(
      serializeScene(registries, original.entry.scene),
    );
    expect(wire.libraries).toEqual({
      material: { [STONE]: JSON.stringify({ version: MATERIAL_ASSET_VERSION, material: createMaterial('#777777') }) },
      physicsMaterial: { [ICE]: expect.any(String) },
      prefab: { [CRATE]: expect.any(String) },
    });
    expect(wire.settings).toEqual(original.settings);
  });
});

describe('a launch snapshot, decoded where it arrives and received with its documents', () => {
  const faults = <T>(decoded: Decoded<T>): string[] =>
    decoded.ok ? [] : decoded.diagnostics.map((fault) => `${fault.path.join('.')}: ${fault.message}`);
  const received = (value: unknown) => receiveLaunch(registries, unwrap(decodeLaunchSnapshotJson(value), 'Launch'));

  it('comes back as it was sent: its entry scene the text that arrived, each kind’s documents their JSON', () => {
    const original = snapshot();
    const wire = encodeLaunchSnapshot(registries, original);

    expect(decodeLaunchSnapshotJson(structuredClone(wire))).toEqual({ ok: true, value: wire });
    const back = received(structuredClone(wire));
    expect(back.entry).toEqual(wire.entry);
    expect(back.settings).toEqual(original.settings);
    expect(unwrap(decodeLibraries(registries, back.libraries), 'the documents')).toEqual(original.libraries);
  });

  it('refuses a snapshot of another version in one line, before anything else in it', () => {
    expect(faults(decodeLaunchSnapshotJson({ ...sent(), version: 1, entry: null }))).toEqual([
      `version: written in format 1; this build reads format ${LAUNCH_SNAPSHOT_VERSION} and does not convert it`,
    ]);
  });

  it('refuses an entry without an id or a name, and an entry scene that is not text, at their paths', () => {
    const { entry } = sent();
    expect(faults(decodeLaunchSnapshotJson({ ...sent(), entry: { name: 'Level', sceneJson: entry.sceneJson } }))).toEqual([
      'entry.id: is missing',
    ]);
    expect(faults(decodeLaunchSnapshotJson({ ...sent(), entry: { ...entry, id: '', name: 3 } }))).toEqual([
      'entry.id: expected a scene id, found ""',
      'entry.name: expected a string, found 3',
    ]);
    expect(faults(decodeLaunchSnapshotJson({ ...sent(), entry: { ...entry, sceneJson: createStarterScene() } }))[0]).toMatch(
      /^entry\.sceneJson: expected a string/,
    );
  });

  it('refuses rather than fills or drops: a library key that is no id, a document that is not text, a field it does not know', () => {
    expect(faults(decodeLaunchSnapshotJson({ ...sent(), libraries: { material: { '': '{}' }, prefab: { tree: { not: 'text' } } } }))).toEqual([
      'libraries.material.: expected a key that is an asset id, found ""',
      'libraries.prefab.tree: expected a string, found {"not":"text"}',
    ]);
    expect(faults(decodeLaunchSnapshotJson({ ...sent(), settings: 'x', trap: 1 }))).toEqual([
      'settings: expected an object of settings, found "x"',
      'trap: is no field this build reads',
    ]);
  });

  it('refuses a setting its registered setting refuses, naming it, and carries one it does not register as it came', () => {
    expect(() => received({ ...sent(), settings: { 'physics.gravity': [0, 1] } })).toThrow(
      "The launch's settings\nsettings.physics.gravity: expected three finite numbers",
    );
    const settings = { ...sent().settings, 'modules.weather.wind': 3 };
    expect(received({ ...sent(), settings }).settings).toEqual(settings);
  });

  it('refuses an entry scene or a document its kind refuses, in words naming it', () => {
    const { entry, libraries } = sent();
    expect(() => received({ ...sent(), entry: { ...entry, sceneJson: '[]' } })).toThrow('Scene Level');

    const sideways = JSON.stringify({ version: MATERIAL_ASSET_VERSION, material: { ...createMaterial(), side: 'sideways' } });
    const older = JSON.stringify({ ...JSON.parse(libraries['prefab']?.[CRATE] ?? '{}'), version: PREFAB_FORMAT_VERSION - 1 });
    const both = () => received({ ...sent(), libraries: { material: { stone: sideways }, prefab: { tree: older } } });
    expect(both).toThrow("The launch's documents\nmaterial.stone.material.side: expected one of");
    expect(both).toThrow(`\nprefab.tree.version: written in format ${PREFAB_FORMAT_VERSION - 1}`);
    expect(() => received({ ...sent(), libraries: { prefab: { tree: '{ not json' } } })).toThrow(
      /^The launch's documents\nprefab\.tree: is not JSON/,
    );
  });

  it('carries a document of a kind it does not register as it came: its module may be in the player', () => {
    const { libraries } = received({ ...sent(), libraries: { 'probe.note': { n1: '{"version":9}' } } });
    expect(libraries).toEqual({ 'probe.note': { n1: { version: 9 } } });
  });
});
