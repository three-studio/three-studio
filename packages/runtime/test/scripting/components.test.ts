import {
  assertDefined,
  createEntity,
  findComponent,
  type EntityId,
} from '@three-studio/core';
import { Mesh, MeshBasicNodeMaterial, type Object3D } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as samples from '../../../../test/samples/core';
import { heightOf } from '../../../../test/samples/runtime';
import type { Entity } from '../../src/scripting/Entity';
import { worldScriptsOf } from '../../src/scripting/ScriptWorld';
import type { World } from '../../src/world/World';
import { builtInRegistries, sampledRegistries } from '../registries';
import { standInForTheBrowser, takeTheBrowserBack, worldRigOn } from '../worldRig';

/*
 * A script reads a component of the running world's document, frozen, and
 * writes one whole: what it hands over is decoded, as a file is, and goes in
 * through the world's own calls, so the frame's pass mounts and patches it as
 * it does any change. Nothing a script holds is a door into the document.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

const worldRig = worldRigOn(sampledRegistries());

function handle(world: World, id: EntityId): Entity {
  return assertDefined(worldScriptsOf(world)?.entity(id), `the handle of ${id}`);
}

/** The colour a box is drawn in, under the entity's container; `null` once it is gone. */
function colourUnder(object: Object3D): string | null {
  const found = object.children.find((child) => child instanceof Mesh);
  const material = found instanceof Mesh ? found.material : null;
  return material instanceof MeshBasicNodeMaterial ? `#${material.color.getHexString()}` : null;
}

/**
 * A running world of these entities, its scene's own diagnostics — no camera,
 * no light — set aside: what it warns of after is the script's.
 */
async function running(templates: Parameters<typeof worldRig>[0]): Promise<World> {
  const { world } = await worldRig(templates);
  world.warnings.length = 0;
  return world;
}

/** What a script is told of a type the game does not have. */
const LACKS = (entity: string, type: string): string =>
  `"${entity}" asked for a "${type}", a component type this game does not have: misspelled, or its module left out of this build, ` +
  'which takes what its scenes hold and its scripts name in quotes.';

describe('a component, through an entity’s handle', () => {
  it('is read as the running document holds it, frozen all through, and is none where the entity holds none', async () => {
    const crate = samples.boxEntity();
    const bare = createEntity('Bare');
    const { world } = await worldRig([crate, bare]);

    const box = assertDefined(handle(world, crate.entity.id).getComponent('sample.box'), 'the box');

    expect(box).toBe(findComponent(world.document, crate.entity.id, 'sample.box'));
    expect(Object.isFrozen(box)).toBe(true);
    expect(Object.isFrozen(box.size)).toBe(true);
    expect(() => Object.assign(box, { color: '#000000' })).toThrow(TypeError);
    expect(handle(world, bare.entity.id).getComponent('sample.box')).toBeNull();
  });

  it('is written whole, and the drawing takes it at the frame’s pass', async () => {
    const crate = samples.boxEntity();
    const world = await running([crate]);
    const entity = handle(world, crate.entity.id);
    const box = assertDefined(entity.getComponent('sample.box'), 'the box');

    expect(entity.setComponent({ ...box, color: '#ff0000' })).toBe(true);
    expect(colourUnder(entity.object3D)).toBe(box.color);

    world.frame(world.fixedStep);

    expect(colourUnder(entity.object3D)).toBe('#ff0000');
    expect(entity.getComponent('sample.box')?.color).toBe('#ff0000');
    expect(Object.isFrozen(entity.getComponent('sample.box'))).toBe(true);
    expect(world.warnings).toEqual([]);
  });

  it('is refused, and the script told, when its type is none this build defines, the entity holds none under its id, or a field does not read', async () => {
    const crate = samples.boxEntity('Crate');
    const world = await running([crate]);
    const entity = handle(world, crate.entity.id);
    const box = assertDefined(entity.getComponent('sample.box'), 'the box');
    const stranger = samples.boxType.create();

    expect(entity.setComponent({ ...box, type: 'acme.glow' })).toBe(false);
    expect(entity.setComponent({ ...box, id: stranger.id })).toBe(false);
    expect(entity.setComponent({ ...box, size: 'large' })).toBe(false);
    expect(entity.setComponent('sample.box')).toBe(false);

    expect(entity.getComponent('sample.box')).toBe(box);
    expect(world.warnings).toEqual([
      LACKS('Crate', 'acme.glow'),
      `"Crate": setComponent was handed a sample.box under the id "${stranger.id}", which the entity does not hold: addComponent adds one.`,
      expect.stringMatching(/^"Crate": setComponent was handed a sample\.box that does not read\nsize: /),
      '"Crate": setComponent was handed no component.',
    ]);
  });

  it('is added with what its type requires, which the frame’s pass builds', async () => {
    const crate = samples.boxEntity();
    const { world } = await worldRig([crate]);
    const entity = handle(world, crate.entity.id);

    const relay = entity.addComponent('sample.relay');

    expect(relay?.type).toBe('sample.relay');
    expect(Object.isFrozen(relay)).toBe(true);
    expect(relay).toBe(entity.getComponent('sample.relay'));
    expect(entity.getComponent('sample.beacon')).not.toBeNull();
    expect(heightOf(world, crate.entity.id)).toBeNull();

    world.frame(world.fixedStep);

    expect(heightOf(world, crate.entity.id)).not.toBeNull();
  });

  it('is not added beside what refuses it, and the script told', async () => {
    const template = samples.eyeEntity();
    const world = await running([template]);
    const entity = handle(world, template.entity.id);
    const eye = entity.getComponent('sample.eye');

    expect(entity.addComponent('sample.eye')).toBeNull();

    expect(entity.getComponent('sample.eye')).toBe(eye);
    expect(world.warnings).toEqual(['"Eye": addComponent("sample.eye") added nothing: it does not fit beside what the entity holds.']);
  });

  it('of a type this game does not have is said once, by whichever call and entity asks for it, and never one that only is not held', async () => {
    // A build carries the modules its game uses: the samples' stand for one left out.
    const without = worldRigOn(builtInRegistries());
    const [player, crate] = [createEntity('Player'), createEntity('Crate')];
    const { world } = await without([player, crate]);
    world.warnings.length = 0;
    const asking = [player, crate].map(({ entity }) => handle(world, entity.id));

    for (const entity of asking) {
      expect(entity.getComponent('prefabInstance')).toBeNull();
      expect(entity.find('prefabInstance')).toBeNull();
    }
    expect(world.warnings).toEqual([]);

    for (const entity of [...asking, ...asking]) {
      expect(entity.getComponent('sample.beacon')).toBeNull();
      expect(entity.find('sample.beacon')).toBeNull();
      expect(entity.setComponent({ id: 'c1', type: 'sample.beacon' })).toBe(false);
      expect(entity.addComponent('sample.beacon')).toBeNull();
      expect(entity.addComponent('sample.relay')).toBeNull();
    }
    expect(world.warnings).toEqual([LACKS('Player', 'sample.beacon'), LACKS('Player', 'sample.relay')]);
  });

  it('is taken off, and its drawing at the frame’s pass', async () => {
    const crate = samples.boxEntity();
    const { world } = await worldRig([crate]);
    const entity = handle(world, crate.entity.id);
    const box = assertDefined(entity.getComponent('sample.box'), 'the box');

    expect(entity.removeComponent(box)).toBe(true);
    expect(entity.removeComponent(box)).toBe(false);
    expect(entity.getComponent('sample.box')).toBeNull();
    expect(colourUnder(entity.object3D)).not.toBeNull();

    world.frame(world.fixedStep);

    expect(colourUnder(entity.object3D)).toBeNull();
  });

  it('is none to read and none to write on an entity destroyed this frame', async () => {
    const crate = samples.boxEntity();
    const world = await running([crate]);
    const entity = handle(world, crate.entity.id);
    const box = assertDefined(entity.getComponent('sample.box'), 'the box');

    world.destroy(crate.entity.id);

    expect(entity.getComponent('sample.box')).toBeNull();
    expect(entity.setComponent({ ...box, color: '#ff0000' })).toBe(false);
    expect(entity.addComponent('sample.relay')).toBeNull();
    expect(entity.removeComponent(box)).toBe(false);
    expect(world.warnings).toEqual([]);
  });
});
