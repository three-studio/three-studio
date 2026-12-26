import {
  assertDefined,
  componentsOf,
  createEntity,
  createPrefabInstance,
  defaultSettings,
  emptyManifest,
  findComponent,
  fixedId,
  instancedId,
  instanceOwnerOf,
  meshType,
  prefabInstanceOf,
  prefabKind,
  prefabVariantOf,
  putComponent,
  writeDocument,
  type AssetEntry,
  type AssetId,
  type ComponentId,
  type EntityId,
  type PrefabDoc,
  type PrefabOverride,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import { nest, prefabWith } from '../../core/test/fixtures';
import { applyInstanceOverrides } from '../src/commands/prefabCommands';
import { addEntity, setComponentNestedField, setTransform } from '../src/commands/sceneCommands';
import type { EditorServices } from '../src/services/services';
import { builtInRegistries } from './registries';
import { savingInto, seed, seedDocuments, testHost, testServices } from './services';

/*
 * Applying sends what one instance changes into its prefab, for every other to
 * show. It moves nothing on the instance it comes from, and loses nothing: what
 * the prefab cannot take stays said there. What it does take means in the file,
 * for each instance, what it meant for that one.
 */

const registries = builtInRegistries();
samples.activate(registries);

const TANK = fixedId('asset', 'tank');
const FAST = fixedId('asset', 'fast-tank');

function entryOf({ id, name }: PrefabDoc): AssetEntry {
  const path = `assets/prefabs/${name}.prefab.json`;
  return {
    id,
    name,
    kind: 'prefab',
    path,
    folder: 'prefabs',
    sizeBytes: 1,
    modifiedAt: 1,
    importedAt: 1,
    hash: 'h',
    settings: defaultSettings(registries, 'prefab', path),
    importedPath: null,
  };
}

/** A window on a project that holds these prefabs, and whose host writes their files. */
function windowOn(...prefabs: readonly PrefabDoc[]) {
  const host = testHost({ 'assets:saveDocument': savingInto(() => services.assets, registries) });
  const services: EditorServices = testServices({ registries, host: host.bridge });
  const { assets, documents, notifications } = services;
  seed(assets.store, { manifest: { ...emptyManifest(), assets: prefabs.map(entryOf) } });
  seedDocuments(assets, prefabKind, new Map(prefabs.map((prefab) => [prefab.id, prefab])));
  /** Until each file a step writes is written. */
  const written = (): Promise<unknown> => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    documents,
    /** A prefab's file, changed since: in Prefab Mode, say. */
    rewrite: (prefab: PrefabDoc): void => seedDocuments(assets, prefabKind, new Map(assets.library(prefabKind).documents).set(prefab.id, prefab)),
    place: (prefab: AssetId): EntityId => addEntity(documents, createEntity('Placed', [createPrefabInstance(prefab)])),
    set: (id: EntityId, component: ComponentId, path: readonly string[], value: unknown): void =>
      setComponentNestedField(documents, registries, notifications, id, component, path, value),
    said: (instance: EntityId) => prefabInstanceOf(documents.content(), instance)?.overrides,
    stored: (id: AssetId): PrefabDoc => assertDefined(assets.library(prefabKind).documents.get(id), 'the stored prefab'),
    apply: async (instance: EntityId): Promise<void> => {
      await applyInstanceOverrides(registries, services, instance);
      await written();
    },
    undo: async (): Promise<void> => {
      documents.undo();
      await written();
    },
    toasts: () => notifications.store.getState().toasts.map(({ kind, title, description }) => [kind, title, description]),
    /** What an instance draws, by id, the instance's own left out: two that draw the same answer the same. */
    drawn: (instance: EntityId): unknown => {
      const { scene } = documents.expanded();
      const entities = [...scene.entities.values()].filter(({ id }) => instanceOwnerOf(id) === instance);
      const byId = Object.fromEntries(
        entities.map((entity) => [
          entity.id,
          { entity, components: componentsOf(registries, scene, entity.id).filter(({ type }) => type !== 'prefabInstance') },
        ]),
      );
      const read: unknown = JSON.parse(JSON.stringify(byId).replaceAll(instance, 'instance'));
      return read;
    },
  };
}

/** A turret that shines, and under it the brain whose program aims it. */
function tank() {
  const beacon = samples.beaconType.create();
  const turret = createEntity('Turret', [beacon]);
  const runner = { ...samples.runnerType.create(), programId: fixedId('asset', 'aim'), values: { target: turret.entity.id, speed: 3 } };
  const brain = createEntity('Brain', [runner]);
  nest(turret, brain);
  const prefab: PrefabDoc = { ...prefabWith('Tank', [turret, brain], turret.entity.id), id: TANK };
  return { prefab, turret: turret.entity.id, beacon: beacon.id, brain: brain.entity.id, runner: runner.id };
}

/*
 * An instance follows its prefab but for what was changed on it. Held whole, the
 * object a changed field is in kept every other field as it was that day: one
 * colour froze a material of twenty-six.
 */
describe('what an instance records of an edit', () => {
  it('is the field changed and no other: what its prefab says of the rest since still reaches it', () => {
    const { prefab, turret, brain, runner } = tank();
    const paint = meshType.create();
    putComponent(prefab, turret, paint);
    const { documents, place, set, said, rewrite } = windowOn(prefab);
    const one = place(TANK);
    const [turretOfOne, brainOfOne] = [instancedId(one, turret), instancedId(one, brain)];

    // The colour it has: nothing is said, and no entry left empty.
    set(turretOfOne, paint.id, ['material', 'color'], paint.material.color);
    expect(said(one)).toEqual({});

    set(turretOfOne, paint.id, ['material', 'color'], '#ff0000');
    set(brainOfOne, runner, ['values', 'target'], one);
    expect(said(one)).toEqual({
      [turret]: { components: { [paint.id]: { 'material.color': '#ff0000' } } },
      [brain]: { components: { [runner]: { 'values.target': one } } },
    });

    const since = structuredClone(prefab);
    putComponent(since, turret, { ...paint, material: { ...paint.material, roughness: 0.1 } });
    const aiming = assertDefined(findComponent(prefab, brain, 'sample.runner'), 'the runner');
    putComponent(since, brain, { ...aiming, values: { ...aiming.values, speed: 9 } });
    rewrite(since);

    const { scene } = documents.expanded();
    expect(findComponent(scene, turretOfOne, 'mesh')?.material).toEqual({ ...paint.material, roughness: 0.1, color: '#ff0000' });
    expect(findComponent(scene, brainOfOne, 'sample.runner')?.values).toEqual({ target: one, speed: 9 });
  });
});

describe("applying an instance's overrides", () => {
  it('shows on every instance what one changed, each program aiming its own turret', async () => {
    const { prefab, turret, beacon, brain, runner } = tank();
    const { documents, place, set, said, stored, apply, undo, toasts, drawn } = windowOn(prefab);
    const [one, other] = [place(TANK), place(TANK)];
    set(instancedId(one, turret), beacon, ['strength'], 0.5);
    set(instancedId(one, brain), runner, ['values', 'speed'], 9);
    set(instancedId(one, brain), runner, ['values', 'cover'], instancedId(one, turret));
    const changed = drawn(one);

    await apply(one);

    expect([drawn(one), drawn(other)]).toEqual([changed, changed]);
    expect(said(one)).toEqual({});
    // By its id in the file: the id it has under this instance would have every
    // tank, in every scene, take cover behind this one's turret.
    expect(findComponent(stored(TANK), brain, 'sample.runner')?.values).toEqual({ target: turret, speed: 9, cover: turret });
    expect(toasts()).toEqual([['success', 'Applied to "Tank"', '2 overrides, now on 2 instances.']]);

    // One step, the file with it.
    await undo();
    expect(stored(TANK)).toEqual(prefab);
    expect(drawn(one)).toEqual(changed);
    expect(documents.store.getState().scene.future).toHaveLength(1);
  });

  it('adds to what a variant says of its base, where only what both say gives way', async () => {
    const { prefab, turret, beacon, brain, runner } = tank();
    const variant: PrefabDoc = { ...prefabVariantOf('Fast Tank', TANK), id: FAST };
    const inVariant = (id: EntityId): EntityId => instancedId(variant.root, id);
    assertDefined(prefabInstanceOf(variant, variant.root), 'its base').overrides = {
      [turret]: { name: 'Fast turret', transform: { scale: [2, 2, 2] }, components: { [beacon]: { strength: 0.5 } } },
      // The name of a property may hold a dot.
      [brain]: { components: { [runner]: { 'values.cover.at': inVariant(turret), 'values.speed': 9 } } },
    };
    const { place, set, said, stored, apply, drawn } = windowOn(prefab, variant);
    const [one, other] = [place(FAST), place(FAST)];
    set(instancedId(one, inVariant(turret)), beacon, ['heading'], 90);
    set(instancedId(one, inVariant(brain)), runner, ['values', 'speed'], 12);
    set(instancedId(one, inVariant(brain)), runner, ['values', 'cover'], instancedId(one, inVariant(turret)));
    const changed = drawn(one);

    await apply(one);

    expect([drawn(one), drawn(other)]).toEqual([changed, changed]);
    expect(said(one)).toEqual({});
    expect(prefabInstanceOf(stored(FAST), variant.root)?.overrides).toEqual({
      [turret]: { name: 'Fast turret', transform: { scale: [2, 2, 2] }, components: { [beacon]: { strength: 0.5, heading: 90 } } },
      [brain]: { components: { [runner]: { 'values.cover': inVariant(turret), 'values.cover.at': inVariant(turret), 'values.speed': 12 } } },
    });
    expect(stored(TANK)).toBe(prefab);
  });

  it('reads back as it was applied where one of the two holds a field whole, as every override did before', async () => {
    const { prefab, turret, brain, runner } = tank();
    const variant: PrefabDoc = { ...prefabVariantOf('Fast Tank', TANK), id: FAST };
    const inVariant = (id: EntityId): EntityId => instancedId(variant.root, id);
    const speaking = (said: Record<string, unknown>) => ({ components: { [runner]: said } });
    const base = assertDefined(prefabInstanceOf(variant, variant.root), 'its base');
    base.overrides = { [brain]: speaking({ values: { target: inVariant(turret), speed: 9 } }) };
    const { documents, place, set, stored, apply, drawn } = windowOn(prefab, variant);
    const [byField, whole] = [place(FAST), place(FAST)];
    const inFile = () => prefabInstanceOf(stored(FAST), variant.root)?.overrides[brain];

    // A field over the whole of what holds it.
    set(instancedId(byField, inVariant(brain)), runner, ['values', 'speed'], 12);
    let changed = drawn(byField);
    await apply(byField);
    expect(drawn(byField)).toEqual(changed);
    expect(inFile()).toEqual(speaking({ values: { target: inVariant(turret), speed: 9 }, 'values.speed': 12 }));

    // The whole over a field. A file sorts its keys: left there, the field would be laid over it.
    documents.mutate('What an older editor recorded', (draft) => {
      const target = instancedId(whole, inVariant(turret));
      assertDefined(prefabInstanceOf(draft, whole), 'the instance').overrides = {
        [inVariant(brain)]: speaking({ values: { target, speed: 20 } }),
      };
    });
    changed = drawn(whole);
    await apply(whole);
    expect(drawn(whole)).toEqual(changed);
    expect(inFile()).toEqual(speaking({ values: { target: inVariant(turret), speed: 20 } }));
  });

  it('leaves on the instance what names the scene around it, and says so: the rest reaches the others', async () => {
    const { prefab, turret, brain, runner } = tank();
    const { documents, place, set, said, stored, apply, undo, toasts, drawn } = windowOn(prefab);
    const player = addEntity(documents, createEntity('Player'));
    const [one, other] = [place(TANK), place(TANK)];
    set(instancedId(one, brain), runner, ['values', 'speed'], 9);
    set(instancedId(one, brain), runner, ['values', 'target'], player);
    const changed = drawn(one);

    await apply(one);

    expect(drawn(one)).toEqual(changed);
    expect(said(one)).toEqual({ [brain]: { components: { [runner]: { 'values.target': player } } } });
    expect(findComponent(documents.expanded().scene, instancedId(other, brain), 'sample.runner')?.values).toEqual({
      target: instancedId(other, turret),
      speed: 9,
    });
    expect(writeDocument(registries, prefabKind, stored(TANK))).not.toContain(player);
    const stays = 'What names this scene stays on this instance.';
    expect(toasts()).toEqual([['success', 'Applied to "Tank"', `1 override, now on 2 instances. ${stays}`]]);

    // There is nothing else to send: neither the scene nor the file is written.
    const [before, file] = [documents.content(), stored(TANK)];
    await apply(one);
    expect(documents.content()).toBe(before);
    expect(stored(TANK)).toBe(file);
    expect(toasts().at(-1)).toEqual(['info', 'Nothing to apply to "Tank"', stays]);

    await undo();
    expect(stored(TANK)).toEqual(prefab);
    expect(drawn(one)).toEqual(changed);
  });

  it('leaves there what names the scene in a prefab its own places, the rest going to that placement', async () => {
    const { prefab, brain, runner } = tank();
    const variant: PrefabDoc = { ...prefabVariantOf('Fast Tank', TANK), id: FAST };
    const inVariant = instancedId(variant.root, brain);
    const { documents, place, set, said, stored, apply, drawn } = windowOn(prefab, variant);
    const player = addEntity(documents, createEntity('Player'));
    const one = place(FAST);
    set(instancedId(one, inVariant), runner, ['values', 'speed'], 9);
    set(instancedId(one, inVariant), runner, ['values', 'target'], player);
    const changed = drawn(one);

    await apply(one);

    expect(drawn(one)).toEqual(changed);
    expect(said(one)).toEqual({ [inVariant]: { components: { [runner]: { 'values.target': player } } } });
    expect(prefabInstanceOf(stored(FAST), variant.root)?.overrides).toEqual({ [brain]: { components: { [runner]: { 'values.speed': 9 } } } });
  });

  it('leaves whole a field held whole that names the scene, with what was changed of it since, and in the words of the scene', async () => {
    const { prefab, turret, brain, runner } = tank();
    const { documents, place, said, stored, apply, drawn } = windowOn(prefab);
    const player = addEntity(documents, createEntity('Player'));
    const [one, other] = [place(TANK), place(TANK)];
    const saying = (instance: EntityId, fields: Record<string, unknown>): void =>
      documents.mutate('As an older editor recorded it', (draft) => {
        assertDefined(prefabInstanceOf(draft, instance), 'the instance').overrides = { [brain]: { components: { [runner]: fields } } };
      });

    // Sent without the whole, the speed would show here as it was before.
    const whole = { values: { target: player, cover: instancedId(one, turret), speed: 9 }, 'values.speed': 12 };
    saying(one, whole);
    let changed = drawn(one);
    await apply(one);
    expect(drawn(one)).toEqual(changed);
    expect(said(one)).toEqual({ [brain]: { components: { [runner]: whole } } });
    expect(stored(TANK)).toBe(prefab);

    // This one names its own turret: the field changed since names the scene, and it alone stays.
    saying(other, { values: { target: instancedId(other, turret), speed: 9 }, 'values.target': player });
    changed = drawn(other);
    await apply(other);
    expect(drawn(other)).toEqual(changed);
    expect(said(other)).toEqual({ [brain]: { components: { [runner]: { 'values.target': player } } } });
    expect(findComponent(stored(TANK), brain, 'sample.runner')?.values).toEqual({ target: turret, speed: 9 });
  });

  it('leaves where its root stands to the instance that moved it', async () => {
    const { prefab, turret } = tank();
    const { documents, place, said, stored, apply, toasts, drawn } = windowOn(prefab);
    const one = place(TANK);
    // The whole pose, as the gizmo writes one.
    setTransform(documents, registries, instancedId(one, turret), { position: [0, 2, 0], rotation: [0, 0, 0], scale: [3, 3, 3] });
    const changed = drawn(one);

    await apply(one);

    expect(drawn(one)).toEqual(changed);
    expect(stored(TANK).entities.get(turret)?.transform).toEqual({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [3, 3, 3] });
    expect(said(one)).toEqual({ [turret]: { transform: { position: [0, 2, 0] } } });

    // Dragged again, it says its whole pose once more. The file has the rest of
    // it already, and is not written.
    const file = stored(TANK);
    setTransform(documents, registries, instancedId(one, turret), { position: [0, 4, 0], rotation: [0, 0, 0], scale: [3, 3, 3] });
    await apply(one);
    expect(said(one)).toEqual({ [turret]: { transform: { position: [0, 4, 0] } } });
    expect(stored(TANK)).toBe(file);
    expect(toasts().at(-1)).toEqual([
      'info',
      'Nothing to apply to "Tank"',
      'The prefab already says the same, except where this instance stands.',
    ]);
  });

  it('leaves on the instance, as it was said, what the prefab cannot take, and says which', async () => {
    const { prefab, turret, beacon, brain, runner } = tank();
    const FLICKER = fixedId('componentType', 'plugin.flicker');
    const F1 = fixedId('component', 'f1');
    prefab.unknownComponents.set(FLICKER, {
      version: 3,
      components: new Map([[turret, new Map([[F1, { id: 'f1', type: 'plugin.flicker', rate: 3 }]])]]),
    });
    const { documents, place, said, stored, apply, toasts, drawn } = windowOn(prefab);
    const one = place(TANK);
    // A component whose module is not here; and a word where the type takes a number.
    const components: PrefabOverride['components'] = {
      [F1]: { rate: 9, lamp: instancedId(one, turret) },
      [beacon]: { strength: 'bright' },
    };
    // And one that names the scene beside one that no longer fits.
    const aiming: PrefabOverride = { components: { [runner]: { 'values.target': one, programId: 3 } } };
    documents.mutate('What a file may hold', (draft) => {
      assertDefined(prefabInstanceOf(draft, one), 'the instance').overrides = { [brain]: aiming, [turret]: { name: 'Lit', components } };
    });
    const changed = drawn(one);

    await apply(one);

    expect(drawn(one)).toEqual(changed);
    expect(said(one)).toEqual({ [turret]: { components }, [brain]: aiming });
    const file = stored(TANK);
    expect(file.entities.get(turret)?.name).toBe('Lit');
    expect(file.unknownComponents).toEqual(prefab.unknownComponents);
    expect(findComponent(file, turret, 'sample.beacon')).toEqual(findComponent(prefab, turret, 'sample.beacon'));
    const left =
      'What it changes of Runner (no longer fits), plugin.flicker (module not installed), Beacon (no longer fits) stays on this instance. ' +
      'What names this scene stays on this instance.';
    expect(toasts()).toEqual([['warning', 'Applied to "Tank"', `1 override, now on 1 instance. ${left}`]]);

    const before = documents.content();
    await apply(one);
    expect(documents.content()).toBe(before);
    expect(toasts().at(-1)).toEqual(['warning', 'Nothing to apply to "Tank"', left]);
  });
});
