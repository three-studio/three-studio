import { describe, expect, it } from 'vitest';
import { prefabKind } from '../src/assets/kinds';
import {
  brokenReferencesOf,
  collectSceneAssets,
  findAssetUsage,
  findBrokenReferences,
  findPrefabInstances,
  isUsed,
  totalUses,
} from '../src/assets/references';
import { createPrefabInstance } from '../src/components/prefabInstance/defaults';
import { fixedId, type AssetId } from '../src/ids';
import { createEntity } from '../src/scene/entity';
import { expandPrefabs, instancedId } from '../src/scene/prefab';
import * as samples from '../../../test/samples/core';
import { held, prefabWith, sceneWith } from './fixtures';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
samples.activate(registries);

/*
 * Deleting an asset is the one operation no undo takes back, so what uses it
 * has to be answerable before the file goes. This walks the same places the
 * build collects from — the two disagreeing would mean one shipping a
 * texture the other says nothing references.
 */

const IMAGE = fixedId('asset', 'tex-1');
const HORN = fixedId('asset', 'horn');
const BELL = fixedId('asset', 'bell');
const PREFAB = fixedId('asset', 'prefab-1');

describe('who uses an asset', () => {
  it('finds a signal in an object of a component, in a document, and inside a prefab', () => {
    const calling = fixedId('asset', 'calling');
    const silent = fixedId('asset', 'silent');
    const relay = createEntity('Relay', [{ ...samples.relayType.create(), tuning: samples.tuningOf(HORN) }]);

    const inPrefab = createEntity('Beacon', [{ ...samples.beaconType.create(), signalId: HORN }]);
    const prefab = prefabWith('Lamp', [inPrefab], inPrefab.entity.id);

    const usage = findAssetUsage(
      registries,
      HORN,
      sceneWith([relay]),
      new Map([
        held(
          samples.tuningKind,
          new Map([
            [calling, samples.tuningOf(HORN)],
            [silent, samples.tuningOf(null)],
          ]),
        ),
        held(prefabKind, new Map([[PREFAB, prefab]])),
      ]),
    );

    expect(usage.entities).toEqual([relay.entity.id]);
    expect(usage.documents).toEqual([
      { kind: 'sample.tuning', assetId: calling },
      { kind: 'prefab', assetId: PREFAB },
    ]);
    expect(totalUses(usage)).toBe(3);
  });

  it('finds an image and a program by the id their component carries', () => {
    const programId = fixedId('asset', 'program-1');
    const crate = createEntity('Crate', [{ ...samples.boxType.create(), imageId: IMAGE }]);
    const running = createEntity('Spinner', [{ ...samples.runnerType.create(), programId }]);
    const scene = sceneWith([crate, running]);

    expect(findAssetUsage(registries, IMAGE, scene, new Map()).entities).toEqual([crate.entity.id]);
    expect(findAssetUsage(registries, programId, scene, new Map()).entities).toEqual([running.entity.id]);
    expect(isUsed(findAssetUsage(registries, fixedId('asset', 'audio-1'), scene, new Map()))).toBe(false);
  });

  it('a document that fills an object is used by what links it, ships with their scene, and is a broken reference once gone', () => {
    const slow = fixedId('asset', 'slow');
    const relay = createEntity('Relay', [{ ...samples.relayType.create(), tuningId: slow }]);
    const scene = sceneWith([relay]);

    expect(findAssetUsage(registries, slow, scene, new Map()).entities).toEqual([relay.entity.id]);
    expect(collectSceneAssets(registries, scene, new Map())).toContain(slow);
    expect(findBrokenReferences(registries, scene, new Set())).toEqual([
      { entityId: relay.entity.id, assetId: slow },
    ]);
  });

  it('finds the document of a kind the kernel does not define that names it', () => {
    const slow = fixedId('asset', 'slow');
    const plain = fixedId('asset', 'plain');
    const signal = fixedId('asset', 'signal');
    const tunings = new Map([
      [slow, samples.tuningOf(signal)],
      [plain, samples.tuningOf(null)],
    ]);
    const libraries = new Map([held(samples.tuningKind, tunings)]);

    const usage = findAssetUsage(registries, signal, sceneWith([samples.boxEntity()]), libraries);

    expect(usage).toEqual({ entities: [], documents: [{ kind: 'sample.tuning', assetId: slow }] });
    expect(totalUses(usage)).toBe(1);
  });

  it('says nothing uses an asset nothing names', () => {
    const usage = findAssetUsage(
      registries,
      fixedId('asset', 'tex-spare'),
      sceneWith([samples.boxEntity()]),
      new Map(),
    );
    expect(isUsed(usage)).toBe(false);
  });

  it('is not matched by the slots nobody filled', () => {
    // An unset slot holds `null`, and an empty text names nothing either.
    // Counting them as uses of an asset would report the whole scene.
    const blank = samples.boxType.create();
    Reflect.set(blank, 'imageId', '');
    const scene = sceneWith([createEntity('Blank', [blank]), samples.boxEntity()]);

    expect(isUsed(findAssetUsage(registries, IMAGE, scene, new Map()))).toBe(false);
  });
});

describe('counting prefab instances', () => {
  it('lists the entities placing one, and only that one', () => {
    const instance = (assetId: AssetId) =>
      createEntity('Tree', [createPrefabInstance(assetId)]);
    const a = instance(PREFAB);
    const b = instance(PREFAB);
    const other = instance(fixedId('asset', 'prefab-2'));

    // The number to show before an Apply: how many objects it is about to
    // change.
    expect(findPrefabInstances(PREFAB, sceneWith([a, b, other])).sort()).toEqual(
      [a.entity.id, b.entity.id].sort(),
    );
  });
});

/*
 * What one entity names that answers to nothing: what the Hierarchy marks on
 * the rows on screen, asked per row rather than walked over the whole scene.
 */
describe('what one entity names that is gone', () => {
  const holds = (known: readonly AssetId[]) => (assetId: AssetId) => known.includes(assetId);

  it('names the assets the project lacks, once each, in the order its components name them', () => {
    const mast = createEntity('Mast', [
      { ...samples.beaconType.create(), signalId: HORN },
      { ...samples.relayType.create(), tuning: samples.tuningOf(HORN) },
      { ...samples.relayType.create(), tuning: samples.tuningOf(BELL) },
    ]);
    const scene = sceneWith([mast]);

    expect(brokenReferencesOf(registries, scene, mast.entity.id, holds([])).assets).toEqual(
      findBrokenReferences(registries, scene, new Set()).map(({ assetId }) => assetId),
    );
    expect(brokenReferencesOf(registries, scene, mast.entity.id, holds([])).assets).toHaveLength(2);
    expect(brokenReferencesOf(registries, scene, mast.entity.id, holds([HORN])).assets).toEqual([BELL]);
  });

  it('answers the one shared empty answer for an entity with nothing broken', () => {
    const plain = samples.boxEntity();
    const scene = sceneWith([plain]);

    const first = brokenReferencesOf(registries, scene, plain.entity.id, holds([]));
    expect(first).toEqual({ assets: [], entitiesNamedBy: [] });
    expect(brokenReferencesOf(registries, scene, plain.entity.id, holds([]))).toBe(first);
  });

  it('names the type of a component naming an entity the scene does not have', () => {
    const frame = createEntity('Frame');
    const door = createEntity('Door', [{ ...samples.relayType.create(), targetId: fixedId('entity', 'gone') }]);
    const free = createEntity('Free', [samples.relayType.create()]);
    const held = createEntity('Held', [{ ...samples.relayType.create(), targetId: frame.entity.id }]);
    const scene = sceneWith([frame, door, free, held]);
    const of = (id: typeof door.entity.id) => brokenReferencesOf(registries, scene, id, holds([])).entitiesNamedBy;

    expect(of(door.entity.id)).toEqual(['sample.relay']);
    expect(of(free.entity.id)).toEqual([]);
    expect(of(held.entity.id)).toEqual([]);
  });

  it('reaches what a prefab places, through the expanded scene', () => {
    const door = createEntity('Door', [{ ...samples.relayType.create(), targetId: fixedId('entity', 'gone') }]);
    const prefab = prefabWith('Door', [door], door.entity.id);
    const host = createEntity('Doorway', [createPrefabInstance(PREFAB)]);

    const { scene } = expandPrefabs(registries, sceneWith([host]), new Map([[PREFAB, prefab]]));

    const placed = instancedId(host.entity.id, door.entity.id);
    expect(brokenReferencesOf(registries, scene, placed, holds([PREFAB])).entitiesNamedBy).toEqual(['sample.relay']);
    expect(brokenReferencesOf(registries, scene, host.entity.id, holds([PREFAB]))).toEqual({ assets: [], entitiesNamedBy: [] });
  });
});
