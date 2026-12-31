import { createEntity, fixedId, type AssetId, type EntityId } from '@three-studio/core';
import { Mesh, Object3D } from 'three/webgpu';
import { describe, expect, it, onTestFinished } from 'vitest';
import * as samples from '../../../test/samples/core';
import { nest, sceneWith } from '../../core/test/fixtures';
import { SceneBinder } from '../src/SceneBinder';
import { ComponentSystem, defineSystem, type SystemHandle } from '../src/systems/ComponentSystem';
import { binderOptions } from './binders';
import { sampledRegistries } from './registries';

/*
 * The binder had no tests at all, which is why five of the twelve bugs found
 * when the scene layer was rewritten lived in it.
 *
 * It is testable under Node without a GPU: `three/webgpu` imports and its
 * objects construct, and the binder only ever builds scene-graph objects. What
 * must never appear here is a `WebGPURenderer` — that one asks for a real
 * device.
 */

const registries = sampledRegistries();

function binderWith(): SceneBinder {
  const binder = new SceneBinder(binderOptions(registries));
  onTestFinished(() => binder.dispose());
  return binder;
}

/** The `Mesh` a box is drawn as, under the entity's container. */
function meshOf(binder: SceneBinder, entityId: EntityId): Mesh {
  const found = binder.getObject(entityId)?.children.find((child) => child instanceof Mesh);
  if (!(found instanceof Mesh)) throw new Error(`no mesh bound for ${entityId}`);
  return found;
}

describe('binding a scene', () => {
  it('gives every entity a container, and every identical box one geometry', () => {
    const one = samples.boxEntity();
    const two = samples.boxEntity();
    const binder = binderWith();

    binder.sync(sceneWith([one, two]));

    expect(binder.getObject(one.entity.id)).toBeDefined();
    expect(binder.getObject(two.entity.id)).toBeDefined();
    expect(binder.root.children).toHaveLength(2);
    // Two boxes of the same size are one set of buffers — the pool is what
    // makes a thousand instances of a prefab affordable.
    expect(binder.poolSizes).toEqual({ geometries: 1 });
  });

  it('rebuilds nothing when a sync brings the same components back', () => {
    const cube = samples.boxEntity();
    const scene = sceneWith([cube]);
    const binder = binderWith();

    binder.sync(scene);
    const first = meshOf(binder, cube.entity.id);
    // Ten syncs of a document nothing touched, as a drag on another entity
    // produces. The list of an entity's components is now built fresh on every
    // read, so comparing its *identity* would differ every time and rebuild the
    // whole scene once per frame — the shadow-map leak, through a new door. The elements
    // still carry immer's identity, and that is what the check uses.
    for (let step = 0; step < 10; step++) binder.sync(scene);

    expect(meshOf(binder, cube.entity.id)).toBe(first);
    expect(binder.poolSizes).toEqual({ geometries: 1 });
  });

  it('drops the binding of an entity the document no longer has', () => {
    const cube = samples.boxEntity();
    const binder = binderWith();

    binder.sync(sceneWith([cube]));
    binder.sync(sceneWith([]));

    expect(binder.getObject(cube.entity.id)).toBeUndefined();
    expect(binder.root.children).toHaveLength(0);
    expect(binder.poolSizes.geometries).toBe(0);
  });
});

describe('removing many at once', () => {
  it('takes them out of the graph and leaves what stays in its order', () => {
    const crates = Array.from({ length: 6 }, () => samples.boxEntity());
    const staying = crates.filter((_, index) => index % 2 === 1);
    const binder = binderWith();
    binder.sync(sceneWith(crates));
    const drawn = staying.map(({ entity }) => binder.getObject(entity.id));

    binder.sync(sceneWith(staying));

    expect(binder.root.children).toEqual(drawn);
  });

  it('hangs a child from where the document puts it when its parent goes', () => {
    const [parent, child, sibling] = [createEntity('Parent'), samples.boxEntity(), samples.boxEntity()];
    const binder = binderWith();
    binder.sync(sceneWith([nest(parent, child, sibling), child, sibling]));
    const [container, orphan] = [binder.getObject(parent.entity.id), binder.getObject(child.entity.id)];

    // The document put the child at the root, and only what went is said to have changed.
    child.entity.parent = null;
    binder.sync(sceneWith([child]), new Set([parent.entity.id, sibling.entity.id]));

    expect(binder.root.children).toEqual([orphan]);
    expect(orphan?.parent).toBe(binder.root);
    expect(container?.parent).toBeNull();
    expect(container?.children).toEqual([]);
  });
});

describe('a component whose asset is loaded again', () => {
  const [CHORUS, VERSE] = [fixedId('asset', 'chorus'), fixedId('asset', 'verse')];

  /** Draws a runner, which nothing else does, and writes down what it is asked. */
  class RunnerSystem extends ComponentSystem<samples.RunnerComponent, SystemHandle> {
    constructor(protected readonly told: string[]) {
      super();
    }

    mount(_entityId: EntityId, { programId }: samples.RunnerComponent): SystemHandle {
      this.told.push(`mount ${programId}`);
      return { objects: [new Object3D()] };
    }

    patch(handle: SystemHandle): SystemHandle {
      return handle;
    }

    unmount(): void {
      this.told.push('unmount');
    }
  }

  class ReloadingSystem extends RunnerSystem {
    override reload(): void {
      this.told.push('reload');
    }
  }

  it.each([
    ['is mounted again, as it is', RunnerSystem, ['unmount', 'mount chorus'], false],
    ['is told to its system, where that one says how it takes it again: what it draws stays up', ReloadingSystem, ['reload'], true],
  ])('%s', (_name, System, asked, stays) => {
    const told: string[] = [];
    const own = sampledRegistries();
    own.systems.register(defineSystem(samples.runnerType.id, () => new System(told)));
    const binder = new SceneBinder(binderOptions(own));
    onTestFinished(() => binder.dispose());
    const running = (programId: AssetId) => createEntity('Runner', [{ ...samples.runnerType.create(), programId }]);
    const [runner, other] = [running(CHORUS), running(VERSE)];
    binder.sync(sceneWith([runner, other]));
    const drawn = () => binder.getObject(runner.entity.id)?.children[0];
    const before = drawn();
    told.length = 0;

    expect([...binder.reloadNaming(new Set([CHORUS]))]).toEqual([runner.entity.id]);

    expect(told).toEqual(asked);
    expect(before).toBeInstanceOf(Object3D);
    expect(drawn() === before).toBe(stays);
  });
});

/*
 * The retire queue is a frame-scale idea, and `sync` is neither once per
 * frame nor guaranteed to happen.
 */
describe('when retired objects are freed', () => {
  it('waits for a frame boundary rather than the next sync', () => {
    const cube = samples.boxEntity();
    const binder = binderWith();
    binder.sync(sceneWith([cube]));
    expect(binder.poolSizes.geometries).toBe(1);

    binder.sync(sceneWith([]));
    binder.sync(sceneWith([]));
    // Two syncs in a row with no render between them is what the editor's asset refresh
    // does — it fires two listeners back to back. Freeing on the second would
    // release a buffer the frame in flight is still encoding.
    expect(binder.poolSizes.geometries).toBe(0);

    binder.beginFrame();
    expect(binder.poolSizes.geometries).toBe(0);
  });
});
