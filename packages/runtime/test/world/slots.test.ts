import {
  createEntity,
  createSceneId,
  noOverrides,
  type Disposable,
  type EntityId,
  type EntityTemplate,
  type EnvironmentDef,
  type SceneDoc,
} from '@three-studio/core';
import { Color, Fog, Group, Object3D, Scene, Texture } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { beaconType, type BeaconComponent } from '../../../../test/samples/core';
import { sceneWith } from '../../../core/test/fixtures';
import { AssetCache } from '../../src/assets/AssetCache';
import { NULL_ASSET_RESOLVER } from '../../src/assets/AssetResolver';
import { ComponentSystem, defineSystem, type SystemContext, type SystemHandle } from '../../src/systems/ComponentSystem';
import { StudioTime } from '../../src/time/StudioTime';
import { LoadedScene, SceneRoot } from '../../src/world/scenes';
import { SceneSlots, type SlotClaim } from '../../src/world/slots';
import { World } from '../../src/world/World';
import { sampledRegistries } from '../registries';
import { standInForTheBrowser, takeTheBrowserBack } from '../worldRig';

/*
 * three's scene has one background, one image that lights it and one fog, and a
 * world holds several scenes: each is claimed, as the view is by a camera, and
 * one claim is drawn.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

const STEP = 1 / 60;

/** An object in a scene of its own, and that scene's root. */
function inScene(name: string): { readonly root: SceneRoot; readonly at: Object3D } {
  const root = new SceneRoot(name);
  const entity = new Group();
  const at = new Object3D();
  root.add(entity.add(at));
  return { root, at };
}

describe('a slot', () => {
  it('draws one claim, and the next once it is given back', () => {
    const scene = new Scene();
    const slots = new SceneSlots(scene);
    const at = new Object3D();
    const [first, second] = [new Fog('#111111'), new Fog('#222222')];

    const one = slots.fog.claim(at, first);
    slots.fog.claim(at, second);
    slots.apply();
    expect(scene.fog).toBe(first);

    one.dispose();
    one.dispose();
    slots.apply();
    expect(scene.fog).toBe(second);
  });

  it('writes what a claim was given last, once, as the frame is prepared', () => {
    const scene = new Scene();
    const slots = new SceneSlots(scene);
    const colour = new Color('#336699');
    const claim = slots.background.claim(scene, { shown: colour, blur: 0, intensity: 1, rotation: 0 });
    expect(scene.background).toBeNull();
    slots.apply();
    expect(scene.background).toBe(colour);

    const sky = new Texture();
    claim.set({ shown: sky, blur: 0.25, intensity: 0.5, rotation: 2 });
    slots.apply();
    expect(scene).toMatchObject({ background: sky, backgroundBlurriness: 0.25, backgroundIntensity: 0.5 });
    expect(scene.backgroundRotation.y).toBe(2);

    // Nothing was claimed since: three's scene is left as it is, whoever wrote on it.
    scene.background = null;
    slots.apply();
    expect(scene.background).toBeNull();
  });

  it('leaves three’s scene as three makes it once nothing claims', () => {
    const scene = new Scene();
    const slots = new SceneSlots(scene);
    const claims: readonly Disposable[] = [
      slots.background.claim(scene, { shown: new Color(), blur: 1, intensity: 3, rotation: 1 }),
      slots.environment.claim(scene, { image: new Texture(), intensity: 3, rotation: 1 }),
      slots.fog.claim(scene, new Fog('#ffffff')),
    ];
    slots.apply();
    for (const claim of claims) claim.dispose();
    slots.apply();

    const fresh = new Scene();
    const read = ({ background, backgroundBlurriness, backgroundIntensity, backgroundRotation, environment, environmentIntensity, environmentRotation, fog }: Scene) =>
      ({ background, backgroundBlurriness, backgroundIntensity, turned: backgroundRotation.y, environment, environmentIntensity, lit: environmentRotation.y, fog });
    expect(read(scene)).toEqual(read(fresh));
  });

  it('is the active scene’s first, then another’s in the order they were loaded, the oldest of each', () => {
    const scene = new Scene();
    const slots = new SceneSlots(scene);
    const [hall, attic, cellar] = [inScene('Hall'), inScene('Attic'), inScene('Cellar')];
    const fogs = { cellar: new Fog('#111111'), attic: new Fog('#222222'), younger: new Fog('#333333') };
    slots.fog.claim(cellar.at, fogs.cellar);
    slots.fog.claim(attic.at, fogs.attic);
    slots.fog.claim(attic.at, fogs.younger);
    const drawnWith = (...order: readonly SceneRoot[]) => {
      slots.refresh(order);
      slots.apply();
      return scene.fog;
    };

    expect(drawnWith(hall.root, attic.root, cellar.root)).toBe(fogs.attic);
    expect(drawnWith(cellar.root, hall.root, attic.root)).toBe(fogs.cellar);
    // One built and not started is no scene of these.
    expect(drawnWith(hall.root)).toBeNull();
  });

  it('counts what is in no scene as the active one’s', () => {
    const scene = new Scene();
    const slots = new SceneSlots(scene);
    const attic = inScene('Attic');
    const [far, own] = [new Fog('#111111'), new Fog('#222222')];
    slots.fog.claim(attic.at, far);
    slots.fog.claim(scene, own);

    slots.refresh([inScene('Hall').root, attic.root]);
    slots.apply();
    expect(scene.fog).toBe(own);
  });
});

/** What a beacon draws, and the fog it claims there. */
interface Misty extends SystemHandle {
  readonly claim: SlotClaim<Fog>;
}

/** A world whose beacons each claim the fog, and the fog of each. */
async function misty(): Promise<{ readonly world: World; readonly fogs: ReadonlyMap<EntityId, Fog> }> {
  const fogs = new Map<EntityId, Fog>();
  class MistSystem extends ComponentSystem<BeaconComponent, Misty> {
    mount(entityId: EntityId, _component: BeaconComponent, ctx: SystemContext): Misty {
      const fog = new Fog('#8899aa');
      fogs.set(entityId, fog);
      const at = new Object3D();
      return { objects: [at], claim: ctx.slots.fog.claim(at, fog) };
    }

    patch(handle: Misty): Misty {
      return handle;
    }

    unmount(handle: Misty): void {
      handle.claim.dispose();
    }
  }

  const registries = sampledRegistries();
  registries.systems.register(defineSystem(beaconType.id, () => new MistSystem()));
  const world = await World.play({
    time: new StudioTime(),
    registries,
    assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
    settings: noOverrides(),
  });
  onTestFinished(() => world.dispose());
  return { world, fogs };
}

const beacon = (name: string): EntityTemplate => createEntity(name, [beaconType.create()]);

const scene = (name: string, templates: readonly EntityTemplate[], environment: Partial<EnvironmentDef> = {}): SceneDoc => {
  const document = sceneWith(templates);
  return { ...document, id: createSceneId(), name, environment: { ...document.environment, ...environment } };
};

async function loaded(world: World, document: SceneDoc): Promise<LoadedScene> {
  const loading = world.loadScene(document);
  await loading.ready;
  return loading;
}

describe('the slots of a world', () => {
  it('follow its scenes: hidden, started, made active, unloaded', async () => {
    const { world, fogs } = await misty();
    const [near, far] = [beacon('Near'), beacon('Far')];
    const drawn = () => {
      world.frame(STEP);
      world.prepareDraw();
      return world.scene.fog;
    };
    const hall = await loaded(world, scene('Hall', []));
    world.setActiveScene(hall);
    world.startScene(hall);
    expect(drawn()).toBeNull();

    // Built hidden behind the one playing: its own waits for its start.
    const attic = await loaded(world, scene('Attic', [near]));
    expect(fogs.has(near.entity.id)).toBe(true);
    expect(drawn()).toBeNull();
    world.startScene(attic);
    expect(drawn()).toBe(fogs.get(near.entity.id));

    // Loaded after it, and drawn over it once it is the active one.
    const cellar = await loaded(world, scene('Cellar', [far]));
    world.startScene(cellar);
    expect(drawn()).toBe(fogs.get(near.entity.id));
    world.setActiveScene(cellar);
    expect(drawn()).toBe(fogs.get(far.entity.id));

    world.unloadScene(cellar);
    expect(drawn()).toBe(fogs.get(near.entity.id));
    world.unloadScene(attic);
    expect(drawn()).toBeNull();
  });

  it('are the active scene’s own, taken and given up with it', async () => {
    const { world } = await misty();
    const colourOf = (): unknown => {
      world.prepareDraw();
      const { background } = world.scene;
      return background instanceof Color ? `#${background.getHexString()}` : background;
    };
    const day = await loaded(world, scene('Day', [], { background: '#88aaff', fogEnabled: true, fogNear: 3 }));
    const night = await loaded(world, scene('Night', [], { background: '#000011' }));
    world.setActiveScene(day);
    world.startScene(day);
    expect(colourOf()).toBe('#88aaff');
    expect(world.scene.fog).toMatchObject({ near: 3 });

    world.setActiveScene(night);
    world.startScene(night);
    expect(colourOf()).toBe('#000011');
    expect(world.scene.fog).toBeNull();
  });

  it('say once what is claimed and not drawn', async () => {
    const { world } = await misty();
    const said = () => world.warnings.filter((line) => line.includes('fog'));
    const hall = await loaded(world, scene('Hall', [beacon('Near')]));
    world.setActiveScene(hall);
    world.startScene(hall);
    expect(said()).toEqual([]);

    // Hidden, it claims beside nothing.
    const attic = await loaded(world, scene('Attic', [beacon('Far')]));
    world.prepareDraw();
    expect(said()).toEqual([]);

    world.startScene(attic);
    for (let frame = 0; frame < 3; frame += 1) world.frame(STEP);
    expect(said()).toEqual(['The fog is claimed 2 times and one is drawn: the active scene’s first, then the oldest.']);
  });
});
