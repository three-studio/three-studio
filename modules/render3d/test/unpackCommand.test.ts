import {
  createEntity,
  createPrefabInstance,
  findComponent,
  fixedId,
  instancedId,
  prefabKind,
} from '@three-studio/core';
import { createModelEntity } from '@three-studio/render3d/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prefabWith, sceneWith } from '../../../packages/core/test/fixtures';
import { contextFor } from '../../../packages/editor/src/commands/command';
import { HIERARCHY_ROW_MENU, buildMenu } from '../../../packages/editor/src/shell/menus';
import { seedDocuments, testServices } from '../../../packages/editor/test/services';
import { unpackModel } from '../src/editor/commands';
import { windowRegistries } from './windowRegistries';

const registries = windowRegistries();

/*
 * Unpack Model writes the scene: during Play it is refused by its `can()`,
 * before the file is loaded or anything is asked, as each gesture that writes
 * it is.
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

  it('has a row of its own in the Hierarchy where it applies, kept while it waits for Stop, greyed and saying why', () => {
    const menu = (id: typeof chair.entity.id) => buildMenu(registries, HIERARCHY_ROW_MENU, on(id));
    const row = (id: typeof chair.entity.id) => menu(id).find((entry) => entry?.label === 'Unpack Model');

    // Between the edits and Create Prefab, a section of its own.
    expect(menu(chair.entity.id).map((entry) => entry?.label ?? '─')).toEqual([
      'Rename', 'Duplicate', 'Delete', '─', 'Unpack Model', '─', 'Create Prefab…',
    ]);
    expect(row(chair.entity.id)?.disabled).toBe(false);
    for (const other of [leg.entity.id, held.entity.id, produced, crate.entity.id]) expect(row(other)).toBeUndefined();

    services.play.play();
    expect(row(chair.entity.id)).toMatchObject({ disabled: true, detail: 'Stop to edit' });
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
