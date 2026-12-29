import { assertDefined, createEntity, fixedId, type AssetId } from '@three-studio/core';
import {
  createMaterial,
  materialKind,
  modelType,
  type MaterialDef,
  type ModelComponent,
} from '@three-studio/render3d/core';
import { AssetCache, ENTITY_ID_KEY, NULL_ASSET_RESOLVER, SceneBinder } from '@three-studio/runtime';
import { BoxGeometry, Mesh, MeshBasicNodeMaterial } from 'three/webgpu';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { held, sceneWith } from '../../../packages/core/test/fixtures';
import { binderOptions } from '../../../packages/runtime/test/binders';
import { materialsOf } from '../src/runtime/materials';
import { ModelSystem, type ModelHandle } from '../src/runtime/model/system';
import { drawnContext } from './context';
import { MODEL_FILES, stubModels } from './modelFiles';
import { gameRegistries } from './registries';

/*
 * What a model draws of its file, whole or one node of it: at the mount when
 * the file is there, later when it lands, and nothing once its entity is gone.
 */

const registries = gameRegistries();

afterEach(() => {
  vi.restoreAllMocks();
});

const CHAIR = fixedId('asset', 'chair');
const SHARED = fixedId('asset', 'shared');
const CHAIR_ENTITY = fixedId('entity', 'chair');
const STOOL_ENTITY = fixedId('entity', 'stool');

/** A cache whose every asset is a chair in two parts, or that knows none: a scene naming a deleted file. */
function chairs(knows = true): AssetCache {
  const part = (name: string) => {
    const mesh = new Mesh(new BoxGeometry(), new MeshBasicNodeMaterial());
    mesh.name = name;
    return mesh;
  };
  stubModels(() => [part('Seat'), part('Back')]);
  return new AssetCache(registries, { resolver: knows ? MODEL_FILES : NULL_ASSET_RESOLVER, idleBudgetBytes: 0 });
}

/** What a model is mounted with: these materials of the project, and these files. */
const context = (materials: ReadonlyMap<AssetId, MaterialDef>, assets: AssetCache) => ({
  ctx: drawnContext(registries, { assets, libraries: new Map([held(materialKind, materials)]) }),
});

const modelComponent = (partial: Partial<ModelComponent> = {}): ModelComponent => ({
  ...modelType.create(),
  assetId: CHAIR,
  ...partial,
});

describe('the model system', () => {
  it('draws the whole file, or the one node its component names, without those beside it', async () => {
    const { ctx } = context(new Map(), chairs());
    const system = new ModelSystem();

    const whole = system.mount(CHAIR_ENTITY, modelComponent(), ctx);
    const seat = system.mount(CHAIR_ENTITY, modelComponent({ nodePath: '0.0.0', nodeName: 'Seat' }), ctx);
    // Held from the mount on, and drawn once the file is there.
    expect([whole.objects, seat.objects]).toEqual([[], []]);
    expect(ctx.assets.stats.held).toBe(2);
    await system.whenLoaded();

    const drawn: string[] = [];
    whole.objects[0]?.traverse(({ name }) => void (name !== '' && drawn.push(name)));
    expect(drawn).toEqual(['Seat', 'Back']);
    // Not the whole file: a two-hundred-node model unpacked would deep-clone
    // itself two hundred times.
    expect(seat.objects.map(({ name }) => name)).toEqual(['Seat']);
  });

  it('draws at the mount itself what is already loaded', async () => {
    const { ctx } = context(new Map([[SHARED, createMaterial()]]), chairs());
    const attach = vi.spyOn(ctx, 'attach');
    const system = new ModelSystem();
    const first = system.mount(CHAIR_ENTITY, modelComponent(), ctx);
    await system.whenLoaded();
    expect(attach).toHaveBeenCalledTimes(1);

    // Whole: its entity's, dressed, and in this world's own copies of the file's materials.
    const seat = { nodePath: '0.0.0', nodeName: 'Seat' };
    const second = system.mount(STOOL_ENTITY, modelComponent({ ...seat, castShadow: true }), ctx);
    const third = system.mount(STOOL_ENTITY, modelComponent({ ...seat, materialId: SHARED }), ctx);
    const [mesh] = second.objects;
    expect(mesh).toMatchObject({ name: 'Seat', castShadow: true, userData: { [ENTITY_ID_KEY]: STOOL_ENTITY } });
    expect(third.objects[0]).toMatchObject({ material: third.material?.material });
    const drawnFirst = first.objects[0]?.getObjectByName('Seat');
    expect(mesh instanceof Mesh && drawnFirst instanceof Mesh && mesh.material === drawnFirst.material).toBe(true);
    // Handed over by the mount, which is not a late arrival.
    expect(attach).toHaveBeenCalledTimes(1);
  });

  it('keeps nothing of a file that lands once its handle is no longer the one mounted', async () => {
    const { ctx } = context(new Map(), chairs());
    vi.spyOn(ctx, 'attach').mockReturnValue(false);
    const system = new ModelSystem();
    const handle = system.mount(CHAIR_ENTITY, modelComponent(), ctx);
    await system.whenLoaded();
    expect(handle.objects).toEqual([]);
  });

  it('draws a placeholder for an asset the project no longer holds, which can be clicked and repaired', () => {
    const { ctx } = context(new Map(), chairs(false));
    const handle = new ModelSystem().mount(CHAIR_ENTITY, modelComponent(), ctx);

    // Something is drawn. Nothing at all is the one outcome that cannot be
    // fixed — an entity drawing nothing is indistinguishable from one that is
    // not there, so it can be neither found nor clicked.
    expect(handle.objects).toHaveLength(1);
    // The picker reads this off whatever the ray hit, so selecting it puts the
    // broken component in the Inspector.
    expect(handle.objects[0]?.userData[ENTITY_ID_KEY]).toBe('chair');
    // Nothing was asked for: an id nothing answers to is not a load that failed.
    expect(ctx.assets.stats.held).toBe(0);
  });

  it('draws every such placeholder of a world with one box, freed after the last', () => {
    const boxOf = ({ objects: [object] }: ModelHandle) => {
      if (!(object instanceof Mesh)) throw new Error('no placeholder is drawn');
      return object;
    };
    const { ctx } = context(new Map(), chairs(false));
    const system = new ModelSystem();
    const chair = system.mount(CHAIR_ENTITY, modelComponent(), ctx);
    const stool = system.mount(STOOL_ENTITY, modelComponent(), ctx);
    const { geometry, material } = boxOf(chair);
    expect(boxOf(stool)).toMatchObject({ geometry, material });

    // Another world's is another box: it goes with its world.
    const elsewhere = new ModelSystem().mount(CHAIR_ENTITY, modelComponent(), ctx);
    expect(boxOf(elsewhere).geometry).not.toBe(geometry);

    const freed = vi.fn();
    geometry.addEventListener('dispose', freed);
    material.addEventListener('dispose', freed);
    system.unmount(chair, ctx);
    ctx.arena.flush();
    expect(freed).not.toHaveBeenCalled();
    system.unmount(stool, ctx);
    ctx.arena.flush();
    expect(freed).toHaveBeenCalledTimes(2);
  });

  it('remounts for a different node, and not for a shadow flag', () => {
    const { ctx } = context(new Map(), chairs());
    const system = new ModelSystem();
    const component = modelComponent({ nodePath: '0.0.0', nodeName: 'Seat' });

    const handle = system.mount(CHAIR_ENTITY, component, ctx);

    // A different node is a different object; a checkbox is not worth a network
    // fetch and a parse.
    expect(system.patch(handle, component, { ...component, nodePath: '0.0.1' }, ctx)).toBe('remount');
    expect(system.patch(handle, component, { ...component, castShadow: false }, ctx)).toBe(handle);
  });

  it('holds the material it names once, and gives it back', async () => {
    const { ctx } = context(new Map([[SHARED, createMaterial()]]), chairs());
    const system = new ModelSystem();
    // A single node, so the object the handle holds is the mesh itself.
    const plain = modelComponent({ nodePath: '0.0.0', nodeName: 'Seat' });
    const linked = { ...plain, materialId: SHARED };

    const handle = system.mount(CHAIR_ENTITY, linked, ctx);
    await system.whenLoaded();
    expect(materialsOf(ctx).size).toBe(1);

    // The file's own material is remembered before it is overwritten, so
    // clearing the field puts it back rather than leaving the last override on.
    const [drawn] = handle.objects;
    if (!(drawn instanceof Mesh)) throw new Error('the seat is no mesh');
    const override = drawn.material;
    expect(handle.material?.material).toBe(override);

    const back = system.patch(handle, linked, plain, ctx);
    expect(back).not.toBe('remount');
    expect(materialsOf(ctx).size).toBe(0);
    expect(drawn.material).not.toBe(override);
  });

  it('gives its material back on unmount, whatever else it frees', async () => {
    const { ctx } = context(new Map([[SHARED, createMaterial()]]), chairs());
    const system = new ModelSystem();

    const handle = system.mount(CHAIR_ENTITY, modelComponent({ materialId: SHARED }), ctx);
    await system.whenLoaded();
    system.unmount(handle, ctx);

    // Everything else it draws belongs to the asset cache — the geometries and
    // materials of the file, which every other clone is still drawing.
    expect(materialsOf(ctx).size).toBe(0);
  });
});

/*
 * A glTF that lands after its entity was deleted. `attachModel` guards
 * against an *edit* with a generation counter, but a removed binding keeps its
 * generation, so the guard passes and the model is attached to a container
 * nothing walks any more.
 */
describe('a model that arrives late', () => {
  it('is thrown away when its entity went while it was loading', async () => {
    const entity = createEntity('Crate', [{ ...modelType.create(), assetId: fixedId('asset', 'crate') }]);
    const loads = stubModels(() => [new Mesh()], { manual: true });
    const assets = new AssetCache(registries, { resolver: MODEL_FILES, idleBudgetBytes: 0 });
    const binder = new SceneBinder(binderOptions(registries, { assets }));
    onTestFinished(() => binder.dispose());
    binder.sync(sceneWith([entity]));
    const container = assertDefined(binder.getObject(entity.entity.id), 'the crate');
    // Its format's reader comes first, then the file is asked for.
    const load = await vi.waitFor(() => assertDefined(loads[0], 'the load'));
    binder.sync(sceneWith([]));

    load.land();
    await binder.whenLoaded();

    // Attached to a detached container, pushed into a `binding.objects` nobody
    // reads: neither `dispose()` nor anything else will ever free it.
    expect(container.children).toEqual([]);
    expect(binder.context.assets.stats.held).toBe(0);
  });
});
