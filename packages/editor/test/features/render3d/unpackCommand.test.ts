import { createModelEntity, findComponent, fixedId } from '@three-studio/core';
import { describe, expect, it, vi } from 'vitest';
import { sceneWith } from '../../../../core/test/fixtures';
import { contextFor } from '../../../src/commands/command';
import { unpackModel } from '../../../src/commands/modelCommands';
import { builtInRegistries } from '../../registries';
import { testServices } from '../../services';

const registries = builtInRegistries();

/*
 * Unpack Model writes the scene: during Play it is refused by its `can()`,
 * before the file is loaded or anything is asked, as each gesture of
 * `play.test.ts` is.
 */
describe('Unpack Model', () => {
  const services = testServices({ registries });
  const chair = createModelEntity(fixedId('asset', 'chair'), 'Chair');
  const leg = createModelEntity(fixedId('asset', 'chair'), 'Leg');
  const piece = leg.components.find((component) => component.type === 'model');
  if (piece?.type === 'model') piece.nodePath = '0/1';
  services.documents.load(sceneWith([chair, leg]));
  const on = (...ids: (typeof chair.entity.id)[]) => contextFor(registries, services, ids);

  it('is offered on a model that still draws its whole file, alone', () => {
    expect(unpackModel.can(on(chair.entity.id))).toBe(true);
    expect(unpackModel.can(on(leg.entity.id))).toBe(false);
    expect(unpackModel.can(on(chair.entity.id, leg.entity.id))).toBe(false);
  });

  it('waits for Stop, its file not even loaded', () => {
    const held = vi.spyOn(services.project.cache, 'hold');

    services.play.play();
    expect(unpackModel.can(on(chair.entity.id))).toBe(false);
    expect(unpackModel.waitsForStop(on(chair.entity.id))).toBe(true);
    unpackModel.run(on(chair.entity.id));

    expect(held).not.toHaveBeenCalled();
    expect(findComponent(services.documents.content(), chair.entity.id, 'model')).toBeDefined();
    services.play.stop();
    expect(unpackModel.can(on(chair.entity.id))).toBe(true);
  });
});
