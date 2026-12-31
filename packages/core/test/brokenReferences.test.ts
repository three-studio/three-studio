import { describe, expect, it } from 'vitest';
import { findBrokenReferences } from '../src/assets/references';
import { fixedId, type AssetId } from '../src/ids';
import { createEntity } from '../src/scene/entity';
import * as samples from '../../../test/samples/core';
import { sceneWith } from './fixtures';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
samples.activate(registries);

/*
 * A reference to an asset that is gone is an **ordinary state**, not a fault.
 * Deleting an asset something uses is allowed, and the dialog says so — "N
 * things in this project use it. They will keep the reference and show
 * nothing." A scene saved before the delete keeps it too.
 *
 * What is not allowed is for the author to have no way of seeing it. An entity
 * that draws nothing looks exactly like an entity that is not there, and the
 * only clue was a stack trace in the console.
 */

const HORN = fixedId('asset', 'horn');
const SLOW = fixedId('asset', 'slow');
const GONE = fixedId('asset', 'gone');

const KNOWN: ReadonlySet<AssetId> = new Set([HORN, SLOW]);

/** An entity whose beacon names this signal. */
const calling = (name: string, signalId: AssetId) => createEntity(name, [{ ...samples.beaconType.create(), signalId }]);

describe('what a scene names and the project does not have', () => {
  it('names the entity and the id, so both ends of the break are reachable', () => {
    const tower = calling('Tower', GONE);

    expect(findBrokenReferences(registries, sceneWith([tower]), KNOWN)).toEqual([
      { entityId: tower.entity.id, assetId: GONE },
    ]);
  });

  it('says nothing about an id the project holds', () => {
    expect(findBrokenReferences(registries, sceneWith([calling('Tower', HORN)]), KNOWN)).toEqual([]);
  });

  it('leaves an empty slot alone, which is a field nobody filled', () => {
    // A slot is `null` when it is empty, and an empty text names nothing either.
    // Reporting one would put every unfilled slot in the project on the list.
    const box = samples.boxType.create();
    // Written past the type.
    Reflect.set(box, 'imageId', '');
    const empty = createEntity('Box', [box, samples.beaconType.create()]);

    expect(findBrokenReferences(registries, sceneWith([empty]), KNOWN)).toEqual([]);
  });

  it('reads the slots inside an object of a component, not only its own', () => {
    const relay = createEntity('Relay', [{ ...samples.relayType.create(), tuningId: SLOW, tuning: samples.tuningOf(GONE) }]);

    expect(findBrokenReferences(registries, sceneWith([relay]), KNOWN)).toEqual([
      { entityId: relay.entity.id, assetId: GONE },
    ]);
  });

  it('counts one entity naming one missing id once, however many slots name it', () => {
    // A mast whose beacon and relay both call by one signal is one broken
    // reference to fix, not two to read past.
    const mast = createEntity('Mast', [
      { ...samples.beaconType.create(), signalId: GONE },
      { ...samples.relayType.create(), tuning: samples.tuningOf(GONE) },
    ]);

    expect(findBrokenReferences(registries, sceneWith([mast]), KNOWN)).toHaveLength(1);
  });

  it('reports every entity separately when several name the same missing asset', () => {
    const one = calling('A', GONE);
    const two = calling('B', GONE);

    const broken = findBrokenReferences(registries, sceneWith([one, two]), KNOWN);
    expect(broken.map((entry) => entry.entityId).sort()).toEqual(
      [one.entity.id, two.entity.id].sort(),
    );
  });

  it('finds nothing in a scene that names nothing', () => {
    expect(findBrokenReferences(registries, sceneWith([createEntity('Empty')]), new Set())).toEqual([]);
  });
});
