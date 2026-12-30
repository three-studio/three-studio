import {
  assertDefined,
  componentsOf,
  createCoreRegistries,
  createEntity,
  createPrefabInstance,
  fixedId,
  prefabKind,
  type ComponentTypeId,
  type EntityTemplate,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import { nest, prefabWith, sceneWith } from '../../core/test/fixtures';
import { renameEntity, setEntityLocked, setEntityVisible, setTransform } from '../src/commands/sceneCommands';
import { sceneRows, sceneSignature } from '../src/inspector/scenePane';
import { sampledRegistries } from './registries';
import { seed, seedDocuments, testServices } from './services';

/*
 * The pane shown with nothing selected: under the scene's name, a row for each
 * type a scene draws one of. Read as data, without drawing it, as the panes of
 * the component types are.
 */

const ONE_PER_SCENE: ReadonlySet<ComponentTypeId> = new Set(['sample.beacon', 'sample.relay']);

/** The samples, as if a scene drew one beacon and one relay, and a relay could not sit beside a box. */
const registries = (() => {
  const sampled = sampledRegistries();
  const { components } = createCoreRegistries();
  for (const type of sampled.components.values()) {
    components.register({
      ...type,
      onePerScene: ONE_PER_SCENE.has(type.id),
      excludes: type.id === 'sample.relay' ? ['sample.box'] : type.excludes,
    });
  }
  return { ...sampled, components };
})();

const CRATE = fixedId('asset', 'crate');

/** A window on a scene that holds these, and a crate with a beacon in its project. */
function windowOn(...templates: readonly EntityTemplate[]) {
  const services = testServices({ registries });
  const { documents } = services;
  const lamp = samples.beaconEntity('Lamp');
  seedDocuments(services.assets, prefabKind, new Map([[CRATE, { ...prefabWith('Crate', [lamp], lamp.entity.id), id: CRATE }]]));
  documents.load(sceneWith(templates));
  const row = (label: string) => assertDefined(sceneRows(registries, documents).find((shown) => shown.label === label), label);
  return {
    services,
    documents,
    row,
    /** Each row as it is read: what it is about, then what its button says. */
    shown: () => sceneRows(registries, documents).map(({ label, title }) => `${label}: ${title}`),
    signature: () => sceneSignature(registries, documents),
    /** The entities selected, by name, with the types they hold. */
    selected: () =>
      documents.selection().entities().map(({ id, name }) => [name, componentsOf(registries, documents.content(), id).map(({ type }) => type)]),
    names: () => [...documents.content().entities.values()].map(({ name }) => name),
  };
}

describe('the scene’s own pane', () => {
  it('names the entity that holds the one drawn, which a click selects', () => {
    const near = samples.beaconEntity('Near');
    const { documents, shown, row } = windowOn(near, samples.beaconEntity('Far'));
    expect(shown()).toEqual(['Beacon: Near', 'Relay: Add']);

    row('Beacon').run();
    expect(documents.selection().ids).toEqual([near.entity.id]);

    setEntityVisible(documents, registries, near.entity.id, false);
    expect(shown()).toEqual(['Beacon: Far', 'Relay: Add']);
  });

  it('counts what a placed prefab holds, and selects it there', () => {
    const { documents, shown, row } = windowOn(createEntity('Placed', [createPrefabInstance(CRATE)]));
    expect(shown()).toEqual(['Beacon: Lamp', 'Relay: Add']);

    row('Beacon').run();
    expect(documents.selection().entities().map(({ name }) => name)).toEqual(['Lamp']);
  });

  it('is empty in Prefab Mode, a prefab’s stage being no scene', () => {
    const { documents, signature } = windowOn(samples.beaconEntity());
    const scene = signature();
    documents.openPrefab(CRATE);
    expect(signature()).toBe('');
    documents.load(documents.store.getState().scene.content);
    expect(signature()).toBe(scene);
  });

  it('is built again for another entity or another name, and for nothing else', () => {
    const [near, far] = [samples.beaconEntity('Lamp'), samples.beaconEntity('Lamp')];
    const { documents, signature } = windowOn(near, far);
    const first = signature();

    setTransform(documents, registries, near.entity.id, { position: [1, 2, 3] });
    renameEntity(documents, registries, far.entity.id, 'Far');
    expect(signature()).toBe(first);

    renameEntity(documents, registries, near.entity.id, 'Near');
    const renamed = signature();
    expect(renamed).not.toBe(first);

    renameEntity(documents, registries, far.entity.id, 'Near');
    setEntityVisible(documents, registries, near.entity.id, false);
    expect(signature()).not.toBe(renamed);
  });
});

describe('Add, where a scene draws none', () => {
  it('adds beside what the scene draws one of already, selected, in one step', () => {
    const { documents, row, shown, selected, names } = windowOn(samples.boxEntity(), samples.beaconEntity('Lamp'));
    row('Relay').run();
    expect(selected()).toEqual([['Lamp', ['sample.beacon', 'sample.relay']]]);
    expect(shown()).toEqual(['Beacon: Lamp', 'Relay: Lamp']);

    documents.undo();
    expect(shown()).toEqual(['Beacon: Lamp', 'Relay: Add']);
    expect(selected()).toEqual([]);
    expect(names()).toEqual(['Box', 'Lamp']);
  });

  it('makes an entity of its own where nothing holds another, with what the type requires', () => {
    const { documents, row, selected, names } = windowOn(samples.boxEntity());
    row('Relay').run();
    expect(selected()).toEqual([['Relay', ['sample.beacon', 'sample.relay']]]);
    expect(names()).toEqual(['Box', 'Relay']);

    documents.undo();
    expect(names()).toEqual(['Box']);
  });

  it('makes one too where the other’s entity is locked, a prefab’s, or refuses the type', () => {
    const locked = samples.beaconEntity('Lamp');
    const under = windowOn(locked);
    setEntityLocked(under.documents, locked.entity.id, true);
    under.row('Relay').run();
    expect(under.names()).toEqual(['Lamp', 'Relay']);

    const placed = windowOn(createEntity('Placed', [createPrefabInstance(CRATE)]));
    placed.row('Relay').run();
    expect(placed.names()).toEqual(['Placed', 'Relay']);

    const full = windowOn(createEntity('Lit box', [samples.boxType.create(), samples.beaconType.create()]));
    full.row('Relay').run();
    expect(full.names()).toEqual(['Lit box', 'Relay']);
  });

  it('waits for Stop, when a row still selects', () => {
    const lamp = samples.beaconEntity('Lamp');
    const { services, documents, row } = windowOn(nest(createEntity('Room'), lamp), lamp);
    seed(services.play.store, { playState: 'playing' });

    expect(row('Relay').edits).toBe(true);
    expect(row('Beacon').edits).toBe(false);
    row('Beacon').run();
    expect(documents.selection().ids).toEqual([lamp.entity.id]);
  });
});
