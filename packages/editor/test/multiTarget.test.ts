import {
  componentsOf,
  createEmptyScene,
  createEntity,
  createMeshEntity,
  putComponent,
  type EntityId,
  type MeshComponent,
} from '@three-studio/core';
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

/** Two cubes whose mesh components agree on everything. */
function twoCubes() {
  const a = createMeshEntity('box');
  const b = createMeshEntity('box');
  addEntity(services.documents, a);
  addEntity(services.documents, b);
  return [a, b] as const;
}

describe('reading across several entities', () => {
  it('reads the first entity’s value, from the document rather than a snapshot', () => {
    const [a, b] = twoCubes();
    const mesh = new MultiTarget(registries, services, [a.entity.id, b.entity.id]).components()[0];
    expect(mesh?.read(['castShadow'])).toBe(true);

    // Re-resolved on every read: the panel holds this object across frames, so
    // a target that answered from the component it was built with would go on
    // showing a value the document no longer has.
    services.documents.mutate('Differ', (draft) => {
      (componentsOf(registries, draft, a.entity.id)[0] as MeshComponent).castShadow = false;
    });
    expect(mesh?.read(['castShadow'])).toBe(false);
  });
});

describe('pairing components across entities', () => {
  it('keeps only the types they all have', () => {
    const [a, b] = twoCubes();
    services.documents.mutate('One beacon', (draft) => {
      putComponent(draft, a.entity.id, samples.beaconType.create());
    });

    // Showing a field only some objects have would write it onto the others,
    // which is not what the author asked for.
    const types = new MultiTarget(registries, services, [a.entity.id, b.entity.id]).components().map((c) => c.type);
    expect(types).toEqual(['mesh']);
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
    const [a] = twoCubes();
    expect(new MultiTarget(registries, services, [a.entity.id]).components()).toEqual([]);
  });
});

describe('writing to several entities', () => {
  it('lands as one undo step', () => {
    const [a, b] = twoCubes();
    const mesh = new MultiTarget(registries, services, [a.entity.id, b.entity.id]).components()[0]!;
    const before = services.documents.store.getState().scene.past.length;

    mesh.write(['castShadow'], false, { coalesceKey: 'multi' });

    const meshOf = (id: EntityId) => componentsOf(registries, services.documents.content(), id)[0] as MeshComponent;
    expect(meshOf(a.entity.id).castShadow).toBe(false);
    expect(meshOf(b.entity.id).castShadow).toBe(false);
    // One entry for however many objects — the coalesce key is what merges them.
    expect(services.documents.store.getState().scene.past.length).toBe(before + 1);

    services.documents.undo();
    expect(meshOf(a.entity.id).castShadow).toBe(true);
    expect(meshOf(b.entity.id).castShadow).toBe(true);
  });
});
