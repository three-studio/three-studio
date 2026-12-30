import {
  assertDefined,
  createEmptyScene,
  createEntity,
  createSceneId,
  decodeScene,
  fixedId,
  noOverrides,
  reparentEntity,
  serializeScene,
  unwrap,
  type Disposable,
  type EntityId,
  type EntityTemplate,
  type SceneDoc,
} from '@three-studio/core';
import { Color, Fog, Group, Mesh, Object3D, Scene, Texture } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { relayType, tuningOf, type RelayComponent } from '../../../../test/samples/core';
import { nest, sceneWith } from '../../../core/test/fixtures';
import { AssetCache } from '../../src/assets/AssetCache';
import { NULL_ASSET_RESOLVER } from '../../src/assets/AssetResolver';
import { ComponentSystem, defineSystem, type SystemContext, type SystemHandle } from '../../src/systems/ComponentSystem';
import { StudioTime } from '../../src/time/StudioTime';
import { LoadedScene } from '../../src/world/scenes';
import { SceneSlots, type Backdrop, type SlotClaim } from '../../src/world/slots';
import { World } from '../../src/world/World';
import { sampledRegistries } from '../registries';
import { standInForTheBrowser, takeTheBrowserBack } from '../worldRig';

/*
 * three's scene has one background, one image that lights it and one fog, and a
 * world holds several scenes, each with entities that may bring one: each is
 * claimed, as the view is by a camera, and one claim is drawn.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

const STEP = 1 / 60;

/** An object in a scene of its own, one that is up. */
function inScene(name: string): { readonly scene: LoadedScene; readonly at: Object3D } {
  const scene = new LoadedScene(createEmptyScene(name), null, undefined, []);
  scene.isStarted = true;
  const at = new Object3D();
  scene.root.add(new Group().add(at));
  return { scene, at };
}

const behind = (shown: Backdrop['shown'], casts?: Backdrop['casts']): Backdrop => ({
  shown,
  blur: 0,
  intensity: 1,
  rotation: 0,
  ...(casts && { casts }),
});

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
    const claim = slots.background.claim(scene, behind(colour));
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

  it('leaves three’s scene as three makes it once nothing claims, a neutral grey behind it', () => {
    const scene = new Scene();
    const slots = new SceneSlots(scene);
    const claims: readonly Disposable[] = [
      slots.background.claim(scene, { shown: new Texture(), blur: 1, intensity: 3, rotation: 1 }),
      slots.environment.claim(scene, { from: { image: new Texture(), rotation: 1 }, intensity: 3 }),
      slots.fog.claim(scene, new Fog('#ffffff')),
    ];
    slots.apply();
    for (const claim of claims) claim.dispose();
    slots.apply();

    const read = ({ backgroundBlurriness, backgroundIntensity, backgroundRotation, environment, environmentIntensity, environmentRotation, fog }: Scene) =>
      ({ backgroundBlurriness, backgroundIntensity, turned: backgroundRotation.y, environment, environmentIntensity, lit: environmentRotation.y, fog });
    expect(read(scene)).toEqual(read(new Scene()));
    // Where three clears to black.
    expect(scene.background).toEqual(new Color('#2b2f33'));
  });

  it('is the active scene’s first, then another’s in the order they were loaded', () => {
    const scene = new Scene();
    const slots = new SceneSlots(scene);
    const [hall, attic, cellar] = [inScene('Hall'), inScene('Attic'), inScene('Cellar')];
    const fogs = { cellar: new Fog('#111111'), attic: new Fog('#222222') };
    slots.fog.claim(cellar.at, fogs.cellar);
    slots.fog.claim(attic.at, fogs.attic);
    const drawnWith = (active: LoadedScene, ...loaded: readonly LoadedScene[]) => {
      slots.refresh(loaded, active);
      slots.apply();
      return scene.fog;
    };

    expect(drawnWith(hall.scene, hall.scene, attic.scene, cellar.scene)).toBe(fogs.attic);
    expect(drawnWith(cellar.scene, hall.scene, attic.scene, cellar.scene)).toBe(fogs.cellar);
    // Built and not started, it is not there yet.
    attic.scene.isStarted = false;
    expect(drawnWith(hall.scene, hall.scene, attic.scene, cellar.scene)).toBe(fogs.cellar);
    expect(drawnWith(hall.scene, hall.scene)).toBeNull();
  });

  it('counts what is in no scene as the active one’s', () => {
    const scene = new Scene();
    const slots = new SceneSlots(scene);
    const [hall, attic] = [inScene('Hall'), inScene('Attic')];
    const [far, own] = [new Fog('#111111'), new Fog('#222222')];
    slots.fog.claim(attic.at, far);
    slots.fog.claim(scene, own);

    slots.refresh([hall.scene, attic.scene], hall.scene);
    slots.apply();
    expect(scene.fog).toBe(own);
  });

  it('hangs what covers everything in three’s scene itself, for as long as it is drawn', () => {
    const scene = new Scene();
    const slots = new SceneSlots(scene);
    const [near, far] = [new Object3D(), new Object3D()];
    scene.add(near, far);
    const [dome, other] = [new Mesh(), new Mesh()];
    const claim = slots.background.claim(near, behind(dome));
    slots.background.claim(far, behind(other));
    slots.apply();
    // Not under what claims it, where it would be picked, outlined and framed with its entity.
    expect(dome.parent).toBe(scene);
    expect(other.parent).toBeNull();

    claim.set(behind(new Color('#336699')));
    slots.apply();
    expect(dome.parent).toBeNull();
    claim.dispose();
    slots.apply();
    expect(other.parent).toBe(scene);
  });

  it('lights with what is behind the scene, whose light is asked for only then', () => {
    const scene = new Scene();
    const slots = new SceneSlots(scene);
    const image = new Texture();
    const casts = vi.fn(() => ({ image, rotation: 0.5 }));
    slots.background.claim(scene, behind(new Mesh(), casts));
    slots.apply();
    expect(casts).not.toHaveBeenCalled();
    expect(scene.environment).toBeNull();

    const lamp = slots.environment.claim(scene, { from: 'background', intensity: 2 });
    slots.apply();
    expect(scene).toMatchObject({ environment: image, environmentIntensity: 2 });
    expect(scene.environmentRotation.y).toBe(0.5);

    casts.mockClear();
    const [own, turned] = [new Texture(), 1];
    lamp.set({ from: { image: own, rotation: turned }, intensity: 1 });
    slots.apply();
    expect(scene.environment).toBe(own);
    expect(scene.environmentRotation.y).toBe(turned);
    expect(casts).not.toHaveBeenCalled();
  });

  it('lights with nothing where nothing is behind the scene, or what is there casts none', () => {
    const scene = new Scene();
    const slots = new SceneSlots(scene);
    slots.environment.claim(scene, { from: 'background', intensity: 1 });
    slots.apply();
    expect(scene.environment).toBeNull();
    slots.background.claim(scene, behind(new Color()));
    slots.apply();
    expect(scene.environment).toBeNull();
  });
});

/** What a relay draws, and the fog it claims there. */
interface Misty extends SystemHandle {
  readonly claim: SlotClaim<Fog>;
}

/** Registries whose relays, which nothing draws, each claim the fog; the fog of each, and what each was told. */
function mist() {
  const fogs = new Map<EntityId, Fog>();
  const told = new Map<EntityId, boolean[]>();
  class MistSystem extends ComponentSystem<RelayComponent, Misty> {
    mount(entityId: EntityId, _component: RelayComponent, ctx: SystemContext): Misty {
      const fog = new Fog('#8899aa');
      const heard: boolean[] = [];
      fogs.set(entityId, fog);
      told.set(entityId, heard);
      const at = new Object3D();
      return { objects: [at], claim: ctx.slots.fog.claim(at, fog, (drawn) => heard.push(drawn)) };
    }

    patch(handle: Misty): Misty {
      return handle;
    }

    unmount(handle: Misty): void {
      handle.claim.dispose();
    }
  }

  const registries = sampledRegistries();
  registries.systems.register(defineSystem(relayType.id, () => new MistSystem()));
  const options = {
    time: new StudioTime(),
    registries,
    assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
    settings: noOverrides(),
  };
  return { fogs, told, registries, options };
}

const misting = (name: string): EntityTemplate => createEntity(name, [relayType.create()]);

/** Two, the first of the higher id: a file holds its entities by id, so once read it holds this one last. */
function twoMists(): readonly [EntityTemplate, EntityTemplate] {
  const [one, other] = [misting('One'), misting('Other')];
  return one.entity.id > other.entity.id ? [one, other] : [other, one];
}

const scene = (name: string, templates: readonly EntityTemplate[]): SceneDoc => ({ ...sceneWith(templates), id: createSceneId(), name });

/** A game that holds no scene yet, and which entity's fog it draws. */
async function game() {
  const { fogs, told, options } = mist();
  const world = await World.play(options);
  onTestFinished(() => world.dispose());
  const load = async (document: SceneDoc): Promise<LoadedScene> => {
    const loading = world.loadScene(document);
    await loading.ready;
    return loading;
  };
  return {
    world,
    fogs,
    told,
    load,
    start: async (document: SceneDoc, active = false): Promise<LoadedScene> => {
      const loading = await load(document);
      if (active) world.setActiveScene(loading);
      world.startScene(loading);
      return loading;
    },
    /** The entity whose fog the next frame draws; `null` for none. */
    drawn: (): EntityId | null => {
      world.frame(STEP);
      world.prepareDraw();
      return [...fogs].find(([, fog]) => fog === world.scene.fog)?.[0] ?? null;
    },
  };
}

/** The same in an edit view of `document`, which `show` replaces as an edit does. */
function editView(document: SceneDoc) {
  const { fogs, told, registries, options } = mist();
  const world = World.edit({ ...options, document });
  onTestFinished(() => world.dispose());
  return {
    told,
    registries,
    show: (next: SceneDoc) => world.binder.sync(next, new Set(next.entities.keys())),
    drawn: (): EntityId | null => {
      world.prepareDraw();
      return [...fogs].find(([, fog]) => fog === world.scene.fog)?.[0] ?? null;
    },
  };
}

describe('the slots of a world', () => {
  it('follow its scenes: hidden, started, made active, unloaded', async () => {
    const { world, fogs, load, start, drawn } = await game();
    const [near, far] = [misting('Near'), misting('Far')];
    await start(scene('Hall', []), true);
    expect(drawn()).toBeNull();

    // Built hidden behind the one playing: its own waits for its start.
    const attic = await load(scene('Attic', [near]));
    expect(fogs.has(near.entity.id)).toBe(true);
    expect(drawn()).toBeNull();
    world.startScene(attic);
    expect(drawn()).toBe(near.entity.id);

    // Loaded after it, and drawn over it once it is the active one.
    const cellar = await start(scene('Cellar', [far]));
    expect(drawn()).toBe(near.entity.id);
    world.setActiveScene(cellar);
    expect(drawn()).toBe(far.entity.id);

    world.unloadScene(cellar);
    expect(drawn()).toBe(near.entity.id);
    world.unloadScene(attic);
    expect(drawn()).toBeNull();
  });

  /*
   * By age, a claim made by a sky added to an entity older than the other's
   * took over at the next opening: a file holds its entities by id, and its
   * claims are made in that order.
   */
  it('are the first’s in the Hierarchy: the same one once saved and read again, the other once moved above it', () => {
    const [top, below] = twoMists();
    const document = scene('Hall', [top, below]);
    const { registries, show, drawn } = editView(document);
    expect(drawn()).toBe(top.entity.id);

    const read = unwrap(decodeScene(registries, serializeScene(registries, document)), 'the scene');
    expect([...read.entities.keys()]).toEqual([below.entity.id, top.entity.id]);
    expect(editView(read).drawn()).toBe(top.entity.id);

    const moved = structuredClone(document);
    reparentEntity(moved, below.entity.id, null, 0);
    show(moved);
    expect(drawn()).toBe(below.entity.id);
  });

  it('pass over what is hidden, itself or by what is above it, and take it again once shown', () => {
    const [mast, near, far] = [createEntity('Mast'), misting('Near'), misting('Far')];
    const document = scene('Hall', [nest(mast, near), near, far]);
    const { show, drawn } = editView(document);
    expect(drawn()).toBe(near.entity.id);

    const showing = (visible: boolean, at: EntityTemplate) => {
      const next = structuredClone(document);
      const record = next.entities.get(at.entity.id);
      if (record) record.visible = visible;
      show(next);
      return drawn();
    };
    expect(showing(false, near)).toBe(far.entity.id);
    expect(showing(true, near)).toBe(near.entity.id);
    expect(showing(false, mast)).toBe(far.entity.id);
    expect(showing(true, mast)).toBe(near.entity.id);
  });

  it('are chosen again when a document changed in place, as a game’s is, hides one', async () => {
    const { world, start, drawn } = await game();
    const [near, far] = [misting('Near'), misting('Far')];
    await start(scene('Hall', [near, far]), true);
    expect(drawn()).toBe(near.entity.id);

    const record = assertDefined(world.document.entities.get(near.entity.id), 'the near one');
    record.visible = false;
    world.binder.sync(world.document, new Set([near.entity.id]));
    expect(drawn()).toBe(far.entity.id);
  });

  it('tell a claim once that it is drawn, and once that it is no longer', async () => {
    const { world, told, start, drawn } = await game();
    const [near, far, third] = [misting('Near'), misting('Far'), misting('Third')];
    const hall = await start(scene('Hall', [near, third]), true);
    const cellar = await start(scene('Cellar', [far]));
    for (let frame = 0; frame < 3; frame += 1) drawn();
    expect([near, third, far].map(({ entity }) => told.get(entity.id))).toEqual([[true], [], []]);

    world.setActiveScene(cellar);
    drawn();
    expect(told.get(near.entity.id)).toEqual([true, false]);
    expect(told.get(far.entity.id)).toEqual([true]);
    world.setActiveScene(hall);
    drawn();
    expect(told.get(near.entity.id)).toEqual([true, false, true]);

    // Told as it is given back, before any frame: what followed it clears up in one place.
    world.unloadScene(hall);
    expect(told.get(near.entity.id)).toEqual([true, false, true, false]);
    expect(told.get(third.entity.id)).toEqual([]);
  });

  it('say once two of one scene, naming both, and nothing of another scene’s that is not drawn', async () => {
    const { world, start, drawn } = await game();
    const said = () => world.warnings.filter((line) => line.includes('fog'));
    await start(scene('Hall', [misting('Near')]), true);
    await start(scene('Attic', [misting('Far')]));
    drawn();
    expect(said()).toEqual([]);

    const hidden = misting('Hidden');
    hidden.entity.visible = false;
    await start(scene('Cellar', [misting('Mist'), hidden, misting('Smoke')]));
    await start(scene('Yard', []));
    for (let frame = 0; frame < 3; frame += 1) drawn();
    expect(said()).toEqual(['A scene draws one fog, the first in its Hierarchy: "Mist", not "Smoke".']);
  });

  it('say what a scene will draw once it is up, in the active one’s place or beside it', async () => {
    const { world, fogs, load, start, drawn } = await game();
    const near = misting('Near');
    await start(scene('Hall', [near]), true);
    expect(drawn()).toBe(near.entity.id);
    const willDraw = (loaded: LoadedScene, active: boolean) => {
      const { fog } = world.slots.drawnIn(loaded, active);
      return [...fogs].find(([, each]) => each === fog)?.[0] ?? null;
    };

    // Two of its own, still hidden: the first in the Hierarchy of its own document, claimed again after the other or not.
    const SIGNAL = fixedId('asset', 'signal');
    const [first, second] = [createEntity('First', [{ ...relayType.create(), tuning: tuningOf(SIGNAL) }]), misting('Second')];
    const cellar = await load(scene('Cellar', [first, second]));
    expect(willDraw(cellar, true)).toBe(first.entity.id);
    world.reloadAsset(SIGNAL);
    world.frame(STEP);
    expect(willDraw(cellar, true)).toBe(first.entity.id);
    expect(willDraw(cellar, false)).toBe(near.entity.id);
    // The one it replaces goes with its own.
    const yard = await load(scene('Yard', []));
    expect(willDraw(yard, true)).toBeNull();
    expect(willDraw(yard, false)).toBe(near.entity.id);

    // Asked, and nothing drawn is another.
    expect(drawn()).toBe(near.entity.id);
  });
});
