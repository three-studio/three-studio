import { describe, expect, it } from 'vitest';
import { assertDefined } from '../src/assert';
import { prefabKind } from '../src/assets/kinds';
import { collectSceneAssets, componentTypesIn, unknownComponentTypes } from '../src/assets/references';
import { createPrefabInstance } from '../src/components/prefabInstance/defaults';
import { unwrap } from '../src/decoded';
import { fixedId, type AssetId } from '../src/ids';
import { sceneName } from '../src/project/schema';
import { createEntity } from '../src/scene/entity';
import { decodeScene, serializeScene } from '../src/scene/serialization';
import * as samples from '../../../test/samples/core';
import { held, prefabWith, sceneWith } from './fixtures';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
samples.activate(registries);

/*
 * What a loading bar counts. The document is a few kilobytes of JSON and the
 * wait is entirely its assets, so this list is the difference between a bar
 * that means something and one that jumps from nothing to done.
 */

const SLOW = fixedId('asset', 'slow');
const BRICK = fixedId('asset', 'tex-brick');
const HORN = fixedId('asset', 'horn');
const BELL = fixedId('asset', 'bell');
const GONG = fixedId('asset', 'gong');
const PREFAB_LAMP = fixedId('asset', 'prefab-lamp');
const PREFAB_ROOM = fixedId('asset', 'prefab-room');
const PREFAB_LOOP = fixedId('asset', 'prefab-loop');
const DOORMAN = fixedId('asset', 'doorman');
const TEX_DOOR = fixedId('asset', 'tex-door');

describe('what a scene needs before it can be shown', () => {
  it('collects images, signals and what a linked tuning names itself', () => {
    const crate = createEntity('Crate', [{ ...samples.boxType.create(), imageId: BRICK }]);
    const relay = createEntity('Relay', [{ ...samples.relayType.create(), tuningId: SLOW, tuning: samples.tuningOf(HORN) }]);

    const ids = collectSceneAssets(
      registries,
      sceneWith([crate, relay]),
      new Map([held(samples.tuningKind, new Map([[SLOW, samples.tuningOf(BELL)]]))]),
    );

    // The shared tuning's signal is named by nothing in the scene; miss it and
    // the level calls a frame late, without a sound.
    expect(ids.sort()).toEqual([SLOW, BRICK, HORN, BELL].sort());
  });

  it('follows a prefab into its contents, and through a nested one', () => {
    const inner = createEntity('Lamp', [{ ...samples.beaconType.create(), signalId: GONG }]);
    const lamp = prefabWith('Lamp', [inner], inner.entity.id);

    const roomRoot = createEntity('Room', [
      createPrefabInstance(PREFAB_LAMP),
    ]);
    const room = prefabWith('Room', [roomRoot], roomRoot.entity.id);

    const host = createEntity('Room', [
      createPrefabInstance(PREFAB_ROOM),
    ]);

    const ids = collectSceneAssets(
      registries,
      sceneWith([host]),
      new Map([
        held(
          prefabKind,
          new Map([
            [PREFAB_LAMP, lamp],
            [PREFAB_ROOM, room],
          ]),
        ),
      ]),
    );

    // One id in the scene, a signal two prefabs down: the instance is what the
    // author placed, and the wait is the lamp.
    expect(ids).toContain(GONG);
  });

  it('follows a prefab that contains itself once', () => {
    const root = createEntity('Loop', [
      createPrefabInstance(PREFAB_LOOP),
    ]);
    const loop = prefabWith('Loop', [root], root.entity.id);

    // Once: placed by the scene and by itself, its contents are read one time.
    let read = 0;
    const [kind, { format, documents }] = held(prefabKind, new Map([[PREFAB_LOOP, loop]]));
    const counting = {
      ...format,
      *components(prefab: unknown) {
        read += 1;
        yield* format.components?.(prefab) ?? [];
      },
    };

    expect(collectSceneAssets(registries, sceneWith([root]), new Map([[kind, { format: counting, documents }]]))).toEqual([PREFAB_LOOP]);
    expect(read).toBe(1);
  });

  it('follows a document of a kind the kernel does not define, itself in a prefab, to the file it names', () => {
    const TUNING = fixedId('asset', 'tuning');
    const SIGNAL = fixedId('asset', 'signal');
    const relay = createEntity('Relay', [{ ...samples.relayType.create(), tuningId: TUNING }]);
    const mast = prefabWith('Mast', [relay], relay.entity.id);
    const libraries = new Map([
      held(prefabKind, new Map([[PREFAB_LAMP, mast]])),
      held(samples.tuningKind, new Map([[TUNING, samples.tuningOf(SIGNAL)]])),
    ]);

    // Nothing but the document names the signal: missed, it ships in no build.
    expect(collectSceneAssets(registries, sceneWith([createEntity('Mast', [createPrefabInstance(PREFAB_LAMP)])]), libraries)).toEqual([
      PREFAB_LAMP,
      TUNING,
      SIGNAL,
    ]);
  });
});

describe('what a program is handed, in values no type here describes', () => {
  // What each value is for is said in code the main process never runs, so a
  // string there may be an asset, an entity or a sentence. It counts where a
  // project asset answers to it — and it used to count nowhere, so the texture
  // a script was given shipped in no build that did not ship everything.
  const handed = (values: Record<string, string | number>) =>
    sceneWith([createEntity('Door', [{ ...samples.runnerType.create(), programId: DOORMAN, values }])]);

  it('counts one that names a project asset, and leaves a sentence alone', () => {
    const scene = handed({ texture: 'tex-door', greeting: 'Hello', speed: 3 });
    const known: ReadonlySet<AssetId> = new Set([DOORMAN, TEX_DOOR]);

    expect(collectSceneAssets(registries, scene, new Map(), known).sort()).toEqual([DOORMAN, TEX_DOOR]);
    // Without the project's ids nothing tells the two strings apart, so only
    // the slots that say they hold an asset are read — as a loading bar asks.
    expect(collectSceneAssets(registries, scene, new Map())).toEqual([DOORMAN]);
  });

  it('follows a tuning to the signal it uses', () => {
    const scene = handed({ manner: 'slow' });
    const known: ReadonlySet<AssetId> = new Set([DOORMAN, SLOW, HORN]);
    const tunings = new Map([[SLOW, samples.tuningOf(HORN)]]);

    expect(collectSceneAssets(registries, scene, new Map([held(samples.tuningKind, tunings)]), known).sort()).toEqual([
      DOORMAN,
      HORN,
      SLOW,
    ]);
  });
});

describe('the component types a scene may come to hold', () => {
  const beacon = createEntity('Beacon', [samples.beaconType.create()]);
  const lamp = prefabWith('Lamp', [beacon], beacon.entity.id);
  const libraries = new Map([held(prefabKind, new Map([[PREFAB_LAMP, lamp]]))]);
  const known: ReadonlySet<AssetId> = new Set([PREFAB_LAMP]);
  const spawner = (named: string) =>
    sceneWith([createEntity('Spawner', [{ ...samples.runnerType.create(), programId: DOORMAN, values: { named } }])]);

  it('are its own, and those of a prefab a program is handed', () => {
    const own = componentTypesIn(registries, sceneWith([beacon]), libraries, known);
    const placed = componentTypesIn(registries, spawner(PREFAB_LAMP), libraries, known);

    expect([...own]).toEqual(['sample.beacon']);
    expect([...placed].sort()).toEqual(['sample.beacon', 'sample.runner']);
  });

  it('leave out a prefab nothing names', () => {
    expect([...componentTypesIn(registries, spawner('Hello'), libraries, known)]).toEqual(['sample.runner']);
  });
});

describe('component types this editor does not know', () => {
  it('names them, so a build can say what it could not follow', () => {
    const scene = sceneWith([createEntity('Lamp', [])]);
    // A type no module here defines has no place in a document: it is the file's
    // own table, kept as found, so the scene is read from a file that has one.
    const file = JSON.parse(serializeScene(registries, scene));
    const lamp = assertDefined(Object.keys(file.entities)[0], 'the lamp');
    file.components['plugin.flicker'] = {
      [lamp]: { c1: { id: 'c1', type: 'plugin.flicker', sprite: 'tex-flame' } },
    };
    file.componentVersions['plugin.flicker'] = 1;

    expect(unknownComponentTypes(unwrap(decodeScene(registries, JSON.stringify(file)), 'Scene file'))).toEqual(['plugin.flicker']);
    expect(unknownComponentTypes(sceneWith([]))).toEqual([]);
  });
});

describe('naming a scene', () => {
  it('reduces a path to what a script says', () => {
    // Paths do not survive a build — a build files every scene under its own
    // id — so a script naming one would work in the editor and break in a
    // build. The name is what both ends agree on, through the manifest's alias
    // table.
    expect(sceneName('scenes/Level2.scene.json')).toBe('Level2');
    expect(sceneName('scene.json')).toBe('scene');
    expect(sceneName('Main')).toBe('Main');
  });
});
