import { createEntity, createModelEntity, createPrefabInstance, findComponent, fixedId, instancedId, prefabKind } from '@three-studio/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prefabWith, sceneWith } from '../../../../core/test/fixtures';
import { contextFor } from '../../../src/commands/command';
import { unpackModel } from '../../../src/commands/modelCommands';
import { HIERARCHY_ROW_MENU, buildMenu } from '../../../src/shell/menus';
import { builtInRegistries } from '../../registries';
import { seedDocuments, testServices } from '../../services';

const registries = builtInRegistries();

/*
 * Unpack Model writes the scene: during Play it is refused by its `can()`,
 * before the file is loaded or anything is asked, as each gesture of
 * `play.test.ts` is.
 */
describe('Unpack Model', () => {
  const services = testServices({ registries });
  const CHAIR = fixedId('asset', 'chair');
  const CRATE = fixedId('asset', 'crate');
  const chair = createModelEntity(CHAIR, 'Chair');
  const leg = createModelEntity(CHAIR, 'Leg');
  const piece = leg.components.find((component) => component.type === 'model');
  if (piece?.type === 'model') piece.nodePath = '0/1';
  const held = createModelEntity(CHAIR, 'Held');
  held.entity.locked = true;
  const inside = createModelEntity(CHAIR, 'Inside');
  const crate = createEntity('Crate', [createPrefabInstance(CRATE)]);
  const produced = instancedId(crate.entity.id, inside.entity.id);
  const on = (...ids: (typeof chair.entity.id)[]) => contextFor(registries, services, ids);

  beforeEach(() => {
    seedDocuments(services.assets, prefabKind, new Map([[CRATE, { ...prefabWith('Crate', [inside], inside.entity.id), id: CRATE }]]));
    services.documents.load(sceneWith([chair, leg, held, crate]));
  });

  it('is offered on a model that still draws its whole file, alone', () => {
    expect(unpackModel.can(on(chair.entity.id))).toBe(true);
    expect(unpackModel.can(on(leg.entity.id))).toBe(false);
    expect(unpackModel.can(on(chair.entity.id, leg.entity.id))).toBe(false);
    expect(unpackModel.can(on())).toBe(false);
  });

  it('is refused to an entity that cannot be deleted: a locked one, and one a prefab made', () => {
    expect(unpackModel.can(on(held.entity.id))).toBe(false);
    expect(findComponent(services.documents.expanded().scene, produced, 'model')?.nodePath).toBe('');
    expect(unpackModel.can(on(produced))).toBe(false);
  });

  it('has a row of its own in the Hierarchy where it applies, greyed while it waits for Stop', () => {
    const row = (id: typeof chair.entity.id): boolean | undefined =>
      buildMenu(registries, HIERARCHY_ROW_MENU, on(id)).flatMap((entry) =>
        entry !== null && 'label' in entry && entry.label === 'Unpack Model' ? [entry.disabled !== true] : [],
      )[0];

    expect(row(chair.entity.id)).toBe(true);
    for (const other of [leg.entity.id, held.entity.id, produced, crate.entity.id]) expect(row(other)).toBeUndefined();
    services.play.play();
    expect(row(chair.entity.id)).toBe(false);
    services.play.stop();
  });

  it('waits for Stop, its file not even loaded', () => {
    const hold = vi.spyOn(services.project.cache, 'hold');

    services.play.play();
    expect(unpackModel.can(on(chair.entity.id))).toBe(false);
    expect(unpackModel.waitsForStop(on(chair.entity.id))).toBe(true);
    unpackModel.run(on(chair.entity.id));

    expect(hold).not.toHaveBeenCalled();
    expect(findComponent(services.documents.content(), chair.entity.id, 'model')).toBeDefined();
    services.play.stop();
    expect(unpackModel.can(on(chair.entity.id))).toBe(true);
  });
});
