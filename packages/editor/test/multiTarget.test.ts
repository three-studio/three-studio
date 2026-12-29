import { createEmptyScene, createEntity, findComponent, putComponent, type EntityId } from '@three-studio/core';
import { beforeEach, describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import { addEntity } from '../src/commands/sceneCommands';
import { MultiTarget } from '../src/inspector/target';
import { sampledRegistries } from './registries';
import { testServices } from './services';

const registries = sampledRegistries();
const services = testServices({ registries });

/*
 * Several entities presented as one — Godot's `MultiNodeEdit`, Unity's
 * `serializedObject` with multiple targets.
 *
 * `buildInspector` reads it as an `EntityTarget`, which is why that interface
 * was built before there was anything to put behind it.
 *
 * Two things this file used to check are gone with what they checked. A reading
 * was `{ value, mixed }`, and `mixed` was the dash Unity and Unreal show when
 * the targets disagree — nothing ever drew it, so the tests were the only thing
 * keeping it alive. And `MultiTarget.can` was a second copy of `Selection.can`
 * with no caller; the case it covered, a locked member refusing `translate`
 * while `rename` still passes, is `selection.test.ts`'s, against the copy
 * everything actually asks.
 */


beforeEach(() => {
  services.documents.load(createEmptyScene());
  services.documents.select([]);
});

/** Two boxes whose components agree on everything. */
function twoBoxes() {
  const a = samples.boxEntity();
  const b = samples.boxEntity();
  addEntity(services.documents, a);
  addEntity(services.documents, b);
  return [a, b] as const;
}

const colourOf = (id: EntityId) => findComponent(services.documents.content(), id, 'sample.box')?.color;

describe('reading across several entities', () => {
  it('reads the first entity’s value, from the document rather than a snapshot', () => {
    const [a, b] = twoBoxes();
    const box = new MultiTarget(registries, services, [a.entity.id, b.entity.id]).components()[0];
    expect(box?.read(['color'])).toBe('#ffffff');

    // Re-resolved on every read: the panel holds this object across frames, so
    // a target that answered from the component it was built with would go on
    // showing a value the document no longer has.
    services.documents.mutate('Differ', (draft) => {
      const held = findComponent(draft, a.entity.id, 'sample.box');
      if (held) putComponent(draft, a.entity.id, { ...held, color: '#ff0000' });
    });
    expect(box?.read(['color'])).toBe('#ff0000');
  });
});

describe('pairing components across entities', () => {
  it('keeps only the types they all have', () => {
    const [a, b] = twoBoxes();
    services.documents.mutate('One beacon', (draft) => {
      putComponent(draft, a.entity.id, samples.beaconType.create());
    });

    // Showing a field only some objects have would write it onto the others,
    // which is not what the author asked for.
    const types = new MultiTarget(registries, services, [a.entity.id, b.entity.id]).components().map((c) => c.type);
    expect(types).toEqual(['sample.box']);
  });

  it('pairs by rank when an entity has two of a type', () => {
    const a = createEntity('A', [samples.relayType.create(), samples.relayType.create()]);
    const b = createEntity('B', [samples.relayType.create(), samples.relayType.create()]);
    addEntity(services.documents, a);
    addEntity(services.documents, b);

    // Ids differ between entities, so the pairing is by type and rank — the very
    // reason `EntityTarget` hands back component objects rather than paths.
    expect(new MultiTarget(registries, services, [a.entity.id, b.entity.id]).components()).toHaveLength(2);
  });

  it("shows nothing for a selection of one, which is SingleTarget's job", () => {
    const [a] = twoBoxes();
    expect(new MultiTarget(registries, services, [a.entity.id]).components()).toEqual([]);
  });
});

describe('writing to several entities', () => {
  it('lands as one undo step', () => {
    const [a, b] = twoBoxes();
    const box = new MultiTarget(registries, services, [a.entity.id, b.entity.id]).components()[0];
    const before = services.documents.store.getState().scene.past.length;

    box?.write(['color'], '#ff0000', { coalesceKey: 'multi' });

    expect([a, b].map(({ entity }) => colourOf(entity.id))).toEqual(['#ff0000', '#ff0000']);
    // One entry for however many objects — the coalesce key is what merges them.
    expect(services.documents.store.getState().scene.past.length).toBe(before + 1);

    services.documents.undo();
    expect([a, b].map(({ entity }) => colourOf(entity.id))).toEqual(['#ffffff', '#ffffff']);
  });
});
