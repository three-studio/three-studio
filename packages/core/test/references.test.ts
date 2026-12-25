import {
  createEntity,
  createPrefabInstance,
  createMaterial,
  modelType,
  scriptType,
  createMeshEntity,
  collectSceneAssets,
  findAssetUsage,
  expandPrefabs,
  findBrokenReferences,
  brokenReferencesOf,
  createMeshComponent,
  findPrefabInstances,
  fixedId,
  instancedId,
  isUsed,
  totalUses,
  type AssetId,
  materialKind,
  prefabKind,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import { held, prefabWith, sceneWith } from './fixtures';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
samples.activate(registries);

/*
 * Deleting an asset is the one operation no undo takes back, so what uses it
 * has to be answerable before the file goes. This walks the same places the
 * exporter collects from — the two disagreeing would mean one shipping a
 * texture the other says nothing references.
 */

const TEXTURE = fixedId('asset', 'tex-1');
const SKY = fixedId('asset', 'tex-sky');
const PREFAB = fixedId('asset', 'prefab-1');

describe('who uses an asset', () => {
  it('finds a texture in a mesh slot, in a material asset, and inside a prefab', () => {
    const mat1 = fixedId('asset', 'mat-1');
    const mat2 = fixedId('asset', 'mat-2');
    const box = createMeshComponent('box');
    box.material.normalMap = TEXTURE;
    const mesh = createEntity('Box', [box]);

    const sphere = createMeshComponent('sphere');
    sphere.material.colorMap = TEXTURE;
    const inPrefab = createEntity('Sphere', [sphere]);
    const prefab = prefabWith('Rock', [inPrefab], inPrefab.entity.id);

    const usage = findAssetUsage(
      registries,
      TEXTURE,
      sceneWith([mesh]),
      new Map([
        held(
          materialKind,
          new Map([
            [mat1, { ...createMaterial(), aoMap: TEXTURE }],
            [mat2, createMaterial()],
          ]),
        ),
        held(prefabKind, new Map([[PREFAB, prefab]])),
      ]),
    );

    expect(usage.entities).toEqual([mesh.entity.id]);
    expect(usage.documents).toEqual([
      { kind: 'material', assetId: mat1 },
      { kind: 'prefab', assetId: PREFAB },
    ]);
    expect(totalUses(usage)).toBe(3);
  });

  it('finds a model, a script and a sound by the id their component carries', () => {
    const modelId = fixedId('asset', 'model-1');
    const scriptId = fixedId('asset', 'script-1');
    const model = createEntity('Tree', [{ ...modelType.create(), assetId: modelId }]);
    const scripted = createEntity('Spinner', [
      { ...scriptType.create(), assetId: scriptId },
    ]);
    const scene = sceneWith([model, scripted]);

    expect(findAssetUsage(registries, modelId, scene, new Map()).entities).toEqual([model.entity.id]);
    expect(findAssetUsage(registries, scriptId, scene, new Map()).entities).toEqual([scripted.entity.id]);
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

    const usage = findAssetUsage(registries, signal, sceneWith([createMeshEntity('box')]), libraries);

    expect(usage).toEqual({ entities: [], documents: [{ kind: 'sample.tuning', assetId: slow }], environment: false });
    expect(totalUses(usage)).toBe(1);
  });

  it('finds the scene environment, which is not an entity and holds no component', () => {
    const scene = sceneWith([createMeshEntity('box')]);
    scene.environment.backgroundMode = 'texture';
    scene.environment.backgroundTexture = SKY;

    const usage = findAssetUsage(registries, SKY, scene, new Map());

    // Before this the answer was "nothing in the open scene uses it", and the
    // delete went ahead on a file the whole level was lit by.
    expect(usage.environment).toBe(true);
    expect(isUsed(usage)).toBe(true);
    expect(totalUses(usage)).toBe(1);
  });

  it('counts one image used as both the sky and the light once', () => {
    const scene = sceneWith([createMeshEntity('box')]);
    scene.environment.backgroundMode = 'texture';
    scene.environment.backgroundTexture = SKY;
    scene.environment.environmentTexture = SKY;

    // There is one environment, so it is one use however many of its slots name
    // the file — "2 things use it" would be counting slots, not things.
    expect(totalUses(findAssetUsage(registries, SKY, scene, new Map()))).toBe(1);
  });

  it('says nothing uses an asset nothing names', () => {
    const usage = findAssetUsage(
      registries,
      fixedId('asset', 'tex-spare'),
      sceneWith([createMeshEntity('box')]),
      new Map(),
    );
    expect(isUsed(usage)).toBe(false);
  });

  it('is not matched by the slots nobody filled', () => {
    // A model not yet given a file holds `''` and an unset texture slot holds
    // `null`. Neither names an asset, and counting them as uses of one would
    // report the whole scene.
    const scene = sceneWith([createEntity('Blank', [modelType.create()]), createMeshEntity('box')]);

    expect(isUsed(findAssetUsage(registries, TEXTURE, scene, new Map()))).toBe(false);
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
    const box = createMeshComponent('box');
    box.material.normalMap = TEXTURE;
    box.material.colorMap = TEXTURE;
    box.material.aoMap = SKY;
    const mesh = createEntity('Box', [box]);
    const scene = sceneWith([mesh]);

    expect(brokenReferencesOf(registries, scene, mesh.entity.id, holds([])).assets).toEqual(
      findBrokenReferences(registries, scene, new Set()).map(({ assetId }) => assetId),
    );
    expect(brokenReferencesOf(registries, scene, mesh.entity.id, holds([])).assets).toHaveLength(2);
    expect(brokenReferencesOf(registries, scene, mesh.entity.id, holds([TEXTURE])).assets).toEqual([SKY]);
  });

  it('answers the one shared empty answer for an entity with nothing broken', () => {
    const plain = createMeshEntity('box');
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
