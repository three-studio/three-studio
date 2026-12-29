import { createEmptyScene, fixedId } from '@three-studio/core';
import { beforeEach, describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import { addEntity, reparentEntity } from '../src/commands/sceneCommands';
import { createNotificationsService } from '../src/services/notifications';
import { testServices } from './services';

const { documents } = testServices();
const record = () => documents.store.getState().scene;
const scene = () => documents.content();

beforeEach(() => {
  documents.load(createEmptyScene());
});

/*
 * The same defect through the command rather than through the tree layer, which
 * `packages/core/test/sceneGraph.test.ts` covers on its own. What is being
 * pinned here is the gesture: the drop the hierarchy panel performs, the undo
 * step it must not cost, and the fact that the command delegates its guards
 * instead of keeping its own.
 */
describe('the reparent command', () => {
  it('refuses a parent the document does not contain', () => {
    const cube = samples.boxEntity();
    addEntity(documents, cube);
    const history = record().past.length;

    // What `HierarchyPanel.onDrop` passes when a row a prefab produced is the
    // drop target: an `owner/local` id that names nothing in the document.
    reparentEntity(documents, createNotificationsService(), cube.entity.id, fixedId('entity', 'host/root'));

    expect(scene().entities.get(cube.entity.id)?.parent).toBeNull();
    expect(scene().rootOrder).toContain(cube.entity.id);
    // A refused move is not an edit, so it must not cost an undo step either —
    // and it does not, because the recipe produces no patch.
    expect(record().past.length).toBe(history);
  });

  it('keeps the world placement when the move is allowed', () => {
    const parent = samples.boxEntity();
    parent.entity.transform.position = [0, 0.5, 0];
    addEntity(documents, parent);
    reparentEntity(documents, createNotificationsService(), parent.entity.id, null);

    const child = samples.boxEntity();
    child.entity.transform.position = [0, 0.5, 0];
    addEntity(documents, child);
    const before = scene().entities.get(child.entity.id)?.transform.position;

    reparentEntity(documents, createNotificationsService(), child.entity.id, parent.entity.id);

    // Both sit at y=0.5, so the local transform under a parent at the same
    // height is what puts the child back where it was.
    expect(scene().entities.get(child.entity.id)?.parent).toBe(parent.entity.id);
    expect(scene().entities.get(child.entity.id)?.transform.position[1]).toBeCloseTo(
      (before?.[1] ?? 0) - 0.5,
      5,
    );
  });
});
