import {
  assertDefined,
  createEntity,
  findComponent,
  fixedId,
  skySunDirection,
  type EntityTemplate,
  type SceneDoc,
  type Vec3,
} from '@three-studio/core';
import { createLightEntity, createMeshComponent, render3dBatching } from '@three-studio/render3d/core';
import {
  AssetCache,
  NULL_ASSET_RESOLVER,
  StudioTime,
  World,
  type EditWorldOptions,
  type SubsystemDefinition,
} from '@three-studio/runtime';
import { createWaterEntity } from '@three-studio/water/core';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { sceneWith, settingsWith } from '../../../packages/core/test/fixtures';
import { subsystemsOf } from '../../../packages/runtime/test/registries';
import { WaterSystem } from '../src/runtime/system';
import { litBy, rounded, surfaceOf } from './drawn';
import { gameRegistries } from './registries';

/*
 * A water lit by a light reads it as it is drawn: a light that turns, changes
 * colour, goes or comes back is a change of the light's, not the water's, and
 * one turned by its parent is a change of neither. A subsystem that follows
 * waters is handed one again when the light it names changes.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const LAMP = fixedId('entity', 'lamp');
const POND = fixedId('entity', 'pond');
const STEP = 1 / 60;

/** A directional light turned to shine along +x, orange; and a water lit by it, carrying a mesh too, listed first. */
function lampAndPond(): { lamp: EntityTemplate; pond: EntityTemplate; document: SceneDoc } {
  const lamp = createLightEntity('directional');
  lamp.entity.id = LAMP;
  lamp.entity.transform.rotation = [0, Math.PI / 2, 0];
  const pond = createWaterEntity();
  pond.entity.id = POND;
  pond.components.push(createMeshComponent('box'));
  for (const component of [...lamp.components, ...pond.components]) {
    if (component.type === 'light') component.color = '#ff8800';
    if (component.type === 'water') component.sun = { kind: 'light', entityId: LAMP };
  }
  return { lamp, pond, document: sceneWith([pond, lamp]) };
}

/** The lamp as an edit leaves it: new objects, turned to `rotation`, of `color`. */
function edited(lamp: EntityTemplate, rotation: Vec3, color: string): EntityTemplate {
  return {
    entity: { ...lamp.entity, transform: { ...lamp.entity.transform, rotation } },
    components: lamp.components.map((component) => (component.type === 'light' ? { ...component, color } : component)),
  };
}

function options(document: SceneDoc, definitions: readonly SubsystemDefinition[] = []): EditWorldOptions {
  const registries = gameRegistries();
  return {
    time: new StudioTime(),
    document,
    registries: { ...registries, subsystems: subsystemsOf(definitions) },
    assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
    settings: settingsWith([render3dBatching, false]),
  };
}

/** What the pond's glint comes from in the next frame of a world. */
function pondIn(world: World): ReturnType<typeof litBy> {
  world.prepareDraw();
  return litBy(surfaceOf(world.binder, POND));
}

/** The sky's sun of a document. */
const skyOf = (document: SceneDoc): number[] => rounded(skySunDirection(document.environment.sky));

describe('a water lit by a light, in the edit view', () => {
  it('is lit by its light when built, though it comes first in the document', () => {
    const { document } = lampAndPond();
    const world = World.edit(options(document));
    onTestFinished(() => world.dispose());

    expect(pondIn(world)).toEqual({ direction: [1, 0, 0], color: 'ff8800' });
  });

  it('follows its light as it turns, changes colour, goes and comes back, itself read again by none of it', () => {
    const { lamp, pond, document } = lampAndPond();
    const world = World.edit(options(document));
    onTestFinished(() => world.dispose());
    const patched = vi.spyOn(WaterSystem.prototype, 'patch');
    const changed = new Set([LAMP]);

    world.binder.sync(sceneWith([pond, edited(lamp, [0, -Math.PI / 2, 0], '#00ff00')]), changed);
    expect(pondIn(world)).toEqual({ direction: [-1, 0, 0], color: '00ff00' });

    world.binder.sync(sceneWith([pond]), changed);
    expect(pondIn(world).direction).toEqual(skyOf(document));

    world.binder.sync(sceneWith([pond, lamp]), changed);
    expect(pondIn(world)).toEqual({ direction: [1, 0, 0], color: 'ff8800' });
    expect(patched).not.toHaveBeenCalled();
  });

  it('follows its light as a parent turns it', () => {
    const { lamp, pond } = lampAndPond();
    const crane = createEntity('Crane');
    crane.entity.children = [LAMP];
    const hung = { ...lamp, entity: { ...lamp.entity, parent: crane.entity.id } };
    const world = World.edit(options(sceneWith([pond, crane, hung])));
    onTestFinished(() => world.dispose());
    expect(pondIn(world).direction).toEqual([1, 0, 0]);

    const turned: EntityTemplate = {
      ...crane,
      entity: { ...crane.entity, transform: { ...crane.entity.transform, rotation: [0, Math.PI / 2, 0] } },
    };
    world.binder.sync(sceneWith([pond, turned, hung]), new Set([crane.entity.id]));
    expect(pondIn(world).direction).toEqual([0, 0, -1]);
  });
});

describe('a water lit by a light, in a running world', () => {
  it('follows its light through the frame’s pass, its subsystems handed it again, and nothing else', async () => {
    const { document } = lampAndPond();
    const handed: string[] = [];
    const counting: SubsystemDefinition = {
      id: fixedId('subsystem', 'counting'),
      order: 100,
      mounts: ['water', 'mesh'],
      create: () => ({
        patch: (entityId, previous, next) =>
          void handed.push(`${entityId}:${next.type}${previous === next ? ' as it is' : ''}`),
        dispose() {},
      }),
    };
    const world = await World.play(options(document, [counting]));
    onTestFinished(() => world.dispose());
    const light = assertDefined(findComponent(world.document, LAMP, 'light'), "the lamp's light");

    world.putComponent(LAMP, { ...light, color: '#00ff00' });
    world.frame(STEP);
    expect(pondIn(world)).toEqual({ direction: [1, 0, 0], color: '00ff00' });

    world.deleteComponent(LAMP, light.id);
    world.frame(STEP);
    expect(pondIn(world).direction).toEqual(skyOf(document));

    world.putComponent(LAMP, light);
    world.frame(STEP);
    expect(pondIn(world)).toEqual({ direction: [1, 0, 0], color: 'ff8800' });

    expect(handed).toEqual(['pond:water as it is', 'pond:water as it is', 'pond:water as it is']);
  });
});
