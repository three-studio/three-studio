import {
  LAUNCH_SNAPSHOT_VERSION,
  PREFAB_FORMAT_VERSION,
  assertDefined,
  createDefaultLayer,
  createMaterial,
  createPhysicsMaterial,
  createEntity,
  createPrefabDoc,
  createStarterScene,
  decodeLaunchSnapshotJson,
  encodeLaunchSnapshot,
  decodeScene,
  receiveLaunch,
  fixedId,
  serializeScene,
  type Decoded,
  type LaunchSnapshot,
  type PrefabDoc,
  unwrap,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();

/*
 * The snapshot a device launch sends, checked where it arrives in the main
 * process. It is whatever the renderer sent — a project's own script can call
 * the bridge — and it becomes the files a phone downloads, so every value below
 * that is not a factory's is deliberately wrong.
 *
 * It crosses as the window writes it: the entry scene and each prefab are text,
 * since a document holds Maps and Electron does not promise a Map survives its
 * bridge. Play keeps its documents in memory and encodes nothing.
 */

const STONE = fixedId('asset', 'stone');
const ICE = fixedId('asset', 'ice');
const CRATE = fixedId('asset', 'crate');
const TREE = fixedId('asset', 'tree');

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
    materials: new Map([[STONE, createMaterial('#777777')]]),
    physicsMaterials: new Map([[ICE, { ...createPhysicsMaterial(), friction: 0, frictionCombine: 'min' }]]),
    // Under the id it is filed by, as a prefab read from a library always is.
    prefabs: new Map([
      [CRATE, crate()],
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
  it('carries its entry scene and each prefab as text, and everything else as it is', () => {
    const original = snapshot();

    const wire = encodeLaunchSnapshot(registries, original);

    expect(wire.version).toBe(LAUNCH_SNAPSHOT_VERSION);
    expect(wire.entry).toEqual({ id: 'scene-1', name: 'Level', sceneJson: expect.any(String) });
    // A message, not a file: what the main process reads back from it is the
    // scene that was sent.
    expect(serializeScene(registries, unwrap(decodeScene(registries, wire.entry.sceneJson), 'Scene file'))).toBe(
      serializeScene(registries, original.entry.scene),
    );
    expect(wire.prefabs).toEqual({ [CRATE]: expect.any(String) });
    expect(wire.materials).toEqual(Object.fromEntries(original.materials));
    expect(wire.settings).toEqual(original.settings);
  });
});

describe('a launch snapshot, decoded where it arrives and received with its documents', () => {
  const faults = <T>(decoded: Decoded<T>): string[] =>
    decoded.ok ? [] : decoded.diagnostics.map((fault) => `${fault.path.join('.')}: ${fault.message}`);
  const received = (value: unknown) => receiveLaunch(registries, unwrap(decodeLaunchSnapshotJson(value), 'Launch'));

  it('comes back as it was sent, with the entry scene as it arrived', () => {
    const original = snapshot();
    const wire = encodeLaunchSnapshot(registries, original);

    expect(decodeLaunchSnapshotJson(structuredClone(wire))).toEqual({ ok: true, value: wire });
    const { snapshot: back, entryJson } = received(structuredClone(wire));
    expect(back).toEqual(original);
    expect(entryJson).toBe(wire.entry.sceneJson);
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

  it('refuses rather than fills or drops: a material out of its schema, a library key that is no id, a field it does not know', () => {
    expect(faults(decodeLaunchSnapshotJson({ ...sent(), materials: { stone: { ...createMaterial(), side: 'sideways' } } }))[0]).toMatch(
      /^materials\.stone\.side: expected one of/,
    );
    expect(faults(decodeLaunchSnapshotJson({ ...sent(), physicsMaterials: { '': createPhysicsMaterial() } }))).toEqual([
      'physicsMaterials.: expected a key that is an asset id, found ""',
    ]);
    expect(faults(decodeLaunchSnapshotJson({ ...sent(), prefabs: { tree: { not: 'text' } } }))).toEqual([
      'prefabs.tree: expected a prefab as text, found {"not":"text"}',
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
    expect(received({ ...sent(), settings }).snapshot.settings).toEqual(settings);
  });

  it('refuses an entry scene or a prefab its decoder refuses, in words naming it', () => {
    const { entry } = sent();
    expect(() => received({ ...sent(), entry: { ...entry, sceneJson: '[]' } })).toThrow('Scene Level');
    const older = JSON.stringify({ ...JSON.parse(sent().prefabs[CRATE] ?? '{}'), version: PREFAB_FORMAT_VERSION - 1 });
    expect(() => received({ ...sent(), prefabs: { tree: older } })).toThrow(
      `Prefab tree\nversion: written in format ${PREFAB_FORMAT_VERSION - 1}`,
    );
  });

  it('reads each prefab under the id it arrived by', () => {
    const { prefabs } = received({ ...sent(), prefabs: { tree: sent().prefabs[CRATE] } }).snapshot;
    expect(assertDefined(prefabs.get(TREE), 'the tree prefab').id).toBe(TREE);
  });
});
