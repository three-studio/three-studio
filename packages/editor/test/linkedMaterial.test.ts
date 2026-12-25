import {
  assertDefined,
  createCoreRegistries,
  createEntity,
  createMaterial,
  createMeshComponent,
  findComponent,
  fixedId,
  meshType,
  type AssetId,
  type ComponentDefinition,
  type CoreRegistries,
  type EntityId,
  type MaterialDef,
  type MeshComponent,
  materialKind,
} from '@three-studio/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as samples from '../../../test/samples/core';
import { selectUndoLabel } from '../src/services/documents';
import { sceneWith } from '../../core/test/fixtures';
import { editLinkedAsset, effectiveComponent, linkedAsset } from '../src/inspector/buildInspector';
import { sampledRegistries } from './registries';
import { testServices, seedDocuments, watchSaves } from './services';

const registries = sampledRegistries();
const services = testServices({ registries });

/*
 * An object an asset fills is edited where it is linked: the Inspector shows
 * the asset's values, and an edit goes to its file, as one undo step, for every
 * entity that links it — never into the document. Which objects are linked is
 * what each type's schema declares (`linkedBy`), and nothing else.
 */

const slow = { ...samples.tuningOf(null), gain: 0.05 };
const stone = createMaterial('#777777');
const SLOW = fixedId('asset', 'slow');
const STONE = fixedId('asset', 'stone');
const GONE = fixedId('asset', 'gone');

/** Every promise already settled has run its callbacks: each file write asked has landed. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * The window's asset writes, recorded rather than sent to a main process, and
 * put into the tables as the service's own writes are: an undo compares the
 * file with what its step left there.
 */
const saves = {
  saveMaterial: vi.fn((assetId: AssetId, material: MaterialDef) => {
    seedDocuments(services.assets, materialKind, new Map(services.assets.library(materialKind).documents).set(assetId, material));
  }),
  saveTuning: vi.fn((assetId: AssetId, tuning: samples.RelayComponent['tuning']) => {
    seedDocuments(services.assets, samples.tuningKind, new Map(services.assets.library(samples.tuningKind).documents).set(assetId, tuning));
  }),
};
watchSaves(services.assets).on(materialKind, saves.saveMaterial).on(samples.tuningKind, saves.saveTuning);

beforeEach(() => {
  for (const save of Object.values(saves)) save.mockClear();
  seedDocuments(services.assets, materialKind, new Map([[STONE, stone]]));
  seedDocuments(services.assets, samples.tuningKind, new Map([[SLOW, slow]]));
});

/** Registries holding this one definition, for a type declared otherwise than the built-in. */
function registriesOf(definition: ComponentDefinition): CoreRegistries {
  const made = createCoreRegistries();
  made.components.register(definition);
  return made;
}

/** A Mast whose Relay comes down by its own 0.7, linking `tuningId`. */
function mastLinking(tuningId: AssetId | null): EntityId {
  const relay = { ...samples.relayType.create(), tuningId, tuning: { ...samples.tuningOf(null), gain: 0.7 } };
  const mast = createEntity('Mast', [relay]);
  services.documents.load(sceneWith([mast]));
  return mast.entity.id;
}

/** A Cube whose Mesh links `materialId`. */
function meshLinking(materialId: AssetId | null): EntityId {
  const cube = createEntity('Cube', [{ ...createMeshComponent('box'), materialId }]);
  services.documents.load(sceneWith([cube]));
  return cube.entity.id;
}

const relayOf = (entityId: EntityId): samples.RelayComponent =>
  assertDefined(findComponent(services.documents.content(), entityId, 'sample.relay'), 'its relay');
const meshOf = (entityId: EntityId): MeshComponent =>
  assertDefined(findComponent(services.documents.content(), entityId, 'mesh'), 'its mesh');

describe('a linked document of any kind', () => {
  it('a relay linked to a tuning shows its values, and an edit goes to the asset in one undo step', async () => {
    const mast = mastLinking(SLOW);

    const effective = effectiveComponent(registries, services.play, mast, relayOf(mast));
    expect(effective.type === 'sample.relay' && effective.tuning).toEqual(slow);
    const linked = assertDefined(linkedAsset(registries, services.play, relayOf(mast), ['tuning', 'gain']), 'the link');
    expect(linked).toMatchObject({ kind: 'sample.tuning', assetId: SLOW, path: ['gain'], noun: 'tuning' });

    editLinkedAsset(services, linked, 'Gain', 0.1);
    await settle();
    expect(saves.saveTuning).toHaveBeenLastCalledWith(SLOW, { ...slow, gain: 0.1 });
    expect(relayOf(mast).tuning.gain).toBe(0.7);
    expect(selectUndoLabel(services.documents.store.getState())).toBe('Edit tuning Gain');

    services.documents.undo();
    await settle();
    expect(saves.saveTuning).toHaveBeenLastCalledWith(SLOW, slow);
    services.documents.redo();
    await settle();
    expect(saves.saveTuning).toHaveBeenLastCalledWith(SLOW, { ...slow, gain: 0.1 });
  });

  it('a link the project cannot answer edits the relay’s own values', () => {
    const mast = mastLinking(GONE);

    expect(linkedAsset(registries, services.play, relayOf(mast), ['tuning', 'gain'])).toBeNull();
    const effective = effectiveComponent(registries, services.play, mast, relayOf(mast));
    expect(effective.type === 'sample.relay' && effective.tuning.gain).toBe(0.7);
  });

  it('the asset slot beside the object is the component’s own row, linked or not', () => {
    expect(linkedAsset(registries, services.play, relayOf(mastLinking(SLOW)), ['tuningId'])).toBeNull();
  });
});

describe('a linked material', () => {
  it('a mesh’s linked material shows its values, and keeps its edit going to its asset', async () => {
    const cube = meshLinking(STONE);

    const effective = effectiveComponent(registries, services.play, cube, meshOf(cube));
    expect(effective.type === 'mesh' && effective.material).toEqual(stone);

    editLinkedAsset(services, assertDefined(linkedAsset(registries, services.play, meshOf(cube), ['material', 'roughness']), 'the link'), 'Roughness', 0.2);
    await settle();
    expect(saves.saveMaterial).toHaveBeenLastCalledWith(STONE, { ...stone, roughness: 0.2 });
    expect(selectUndoLabel(services.documents.store.getState())).toBe('Edit material Roughness');
    services.documents.undo();
    await settle();
    expect(saves.saveMaterial).toHaveBeenLastCalledWith(STONE, stone);
  });

  it('a mesh whose material the project lacks shows and edits its own', () => {
    const cube = meshLinking(GONE);

    expect(linkedAsset(registries, services.play, meshOf(cube), ['material', 'roughness'])).toBeNull();
    const effective = effectiveComponent(registries, services.play, cube, meshOf(cube));
    expect(effective.type === 'mesh' && effective.material).toEqual(meshOf(cube).material);
  });
});

describe('an object a type links', () => {
  it('is what the type declares: its label names the edit', async () => {
    // The mesh, its link labelled otherwise: the Inspector reads the type's
    // declaration, and holds no name of its own for it.
    const finish = { ...meshType, links: meshType.links.map((link) => ({ ...link, label: 'Finish' })) };
    const using = registriesOf(finish satisfies ComponentDefinition);
    const cube = meshLinking(STONE);

    const effective = effectiveComponent(using, services.play, cube, meshOf(cube));
    expect(effective.type === 'mesh' && effective.material).toEqual(stone);
    editLinkedAsset(services, assertDefined(linkedAsset(using, services.play, meshOf(cube), ['material', 'roughness']), 'the link'), 'Roughness', 0.2);
    await settle();
    expect(saves.saveMaterial).toHaveBeenLastCalledWith(STONE, { ...stone, roughness: 0.2 });
    expect(selectUndoLabel(services.documents.store.getState())).toBe('Edit finish Roughness');
  });

  it('is not linked where the type declares no link, whatever its fields hold', () => {
    const using = registriesOf({ ...samples.relayType, links: [] } satisfies ComponentDefinition);
    const mast = mastLinking(SLOW);

    expect(linkedAsset(using, services.play, relayOf(mast), ['tuning', 'gain'])).toBeNull();
    const effective = effectiveComponent(using, services.play, mast, relayOf(mast));
    expect(effective.type === 'sample.relay' && effective.tuning.gain).toBe(0.7);
  });

  it('a type that links nothing gets its tuned component back itself', () => {
    const beacon = samples.beaconType.create();
    const entity = createEntity('Lamp', [beacon]);
    services.documents.load(sceneWith([entity]));

    expect(effectiveComponent(registries, services.play, entity.entity.id, beacon)).toBe(beacon);
  });
});
