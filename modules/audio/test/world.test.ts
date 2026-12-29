import { audioSourceType, createAudioListenerEntity } from '@three-studio/audio/core';
import { audioOf } from '@three-studio/audio/runtime';
import {
  assertDefined,
  createEntity,
  createSceneId,
  fixedId,
  noOverrides,
  type AssetId,
  type EntityTemplate,
  type SceneDoc,
} from '@three-studio/core';
import { createCameraEntity } from '@three-studio/render3d/core';
import {
  Behaviour,
  Game,
  StudioTime,
  type AssetCache,
  type GameOptions,
  type RuntimeRegistries,
  type SubsystemDefinition,
  type World,
} from '@three-studio/runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import { subsystemsOf } from '../../../packages/runtime/test/registries';
import {
  bundleOf,
  standInForTheBrowser,
  takeTheBrowserBack,
  withRunner,
  withScript,
  worldRigOn,
} from '../../../packages/runtime/test/worldRig';
import { FakeContext, type FakeParam } from './fakeContext';
import { gameRegistries } from './registries';
import { clipsOf, flush, pageOn } from './rig';

/*
 * Audio in a running world: the ear it places, the sounds a scene starts and
 * takes away with it, and the subsystem's own place in the world's life.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

const STEP = 1 / 60;
const HUM = fixedId('asset', 'hum');
const TALK = fixedId('asset', 'talk');

const worldRig = worldRigOn(gameRegistries());

/** A scene of these templates, under a name and an id of its own: two scenes of one world never share an id. */
function scene(name: string, ...templates: readonly EntityTemplate[]): SceneDoc {
  return { ...sceneWith(templates), id: createSceneId(), name };
}

const speaker = (assetId: AssetId, playOnStart: boolean): EntityTemplate =>
  createEntity('Speaker', [{ ...audioSourceType.create(), assetId, playOnStart, loop: true, spatialBlend: 0 }]);

/** A game over these scenes. Rapier is not what this is about, and it is the one slow thing to load. */
function gameOf(
  scenes: Readonly<Record<string, SceneDoc>>,
  { assets, bundles, registries = gameRegistries() }: {
    assets: AssetCache;
    bundles?: GameOptions['bundles'];
    registries?: RuntimeRegistries;
  },
): Game {
  return new Game({
    time: new StudioTime(),
    source: { read: async (name) => structuredClone(assertDefined(scenes[name], `the scene ${name}`)) },
    registries,
    bundles,
    assets,
    settings: noOverrides(),
  });
}

/** The game's frames until `going` settles: a scene loaded beside another builds as they come. */
async function framed(game: Game, going: Promise<void>): Promise<void> {
  let done = false;
  void going.finally(() => {
    done = true;
  });
  for (let frame = 0; frame < 5000 && !done; frame += 1) {
    game.update(STEP);
    await flush();
  }
  await going;
}

/** The game's world, once it has one. */
const worldOf = (game: Game): World => assertDefined(game.world, 'the world');

/** What each voice of the game is doing. */
const voicesOf = (game: Game) => audioOf(worldOf(game))?.voices.map(({ state }) => state);

describe('the ear of a world', () => {
  // `+ 0` reads −0 as 0: forward is an object's own −Z, negated.
  const triple = (...params: readonly FakeParam[]) => params.map((param) => param.target + 0);

  /** The ear of a page whose output something has opened, and where it is. */
  function heard() {
    const context = new FakeContext();
    pageOn(context).open();
    const { ear } = context;
    return { ear, placed: () => triple(ear.positionX, ear.positionY, ear.positionZ) };
  }

  it('opens no output for a game with no sound, whose mix a script may set all the same', async () => {
    const context = new FakeContext();
    const output = pageOn(context);
    const rig = await worldRig([createCameraEntity(), createAudioListenerEntity()]);
    audioOf(rig.world)?.mixer.setVolume('music', 0.4);
    rig.run(1);

    expect(audioOf(rig.world)?.mixer.busGain('music')).toBe(0.4);
    expect(output.opened).toBeNull();
    expect(context.gains).toHaveLength(0);
  });

  it('places the ear on the camera the game is drawn through, when no entity carries a listener', async () => {
    const { ear, placed } = heard();
    const camera = createCameraEntity();
    camera.entity.transform.position = [3, 4, 5];
    const rig = await worldRig([camera]);

    rig.world.frame(0);

    expect(placed()).toEqual([3, 4, 5]);
    expect(triple(ear.forwardX, ear.forwardY, ear.forwardZ)).toEqual([0, 0, -1]);
    expect(triple(ear.upX, ear.upY, ear.upZ)).toEqual([0, 1, 0]);
  });

  it('says so when two entities carry a listener', async () => {
    const rig = await worldRig([createAudioListenerEntity(), createAudioListenerEntity()]);

    expect(rig.world.warnings).toContain(
      '2 entities carry an Audio Listener; only one ear is placed and the others are ignored.',
    );
  });

  it('gives the ear to a listener spawned, and back to the camera once the listener is destroyed', async () => {
    const { placed } = heard();
    const camera = createCameraEntity();
    camera.entity.transform.position = [3, 4, 5];
    const rig = await worldRig([camera]);
    rig.world.frame(0);
    expect(placed()).toEqual([3, 4, 5]);

    const listener = createAudioListenerEntity();
    listener.entity.transform.position = [-1, 2, -3];
    rig.world.spawn(listener);
    // Mounted at the first frame's pass; the second is the first it runs in.
    rig.world.frame(0);
    rig.world.frame(0);
    expect(placed()).toEqual([-1, 2, -3]);

    rig.world.destroy(listener.entity.id);
    rig.world.frame(0);
    rig.world.frame(0);
    expect(placed()).toEqual([3, 4, 5]);
  });
});

describe('the sounds of a scene', () => {
  it('are decoded before the game shows it, so one that plays on start is heard from the first frame', async () => {
    const context = new FakeContext();
    const decode = context.decodeAudioData.bind(context);
    let decoded = (): void => {};
    const waiting = new Promise<void>((resolve) => {
      decoded = resolve;
    });
    context.decodeAudioData = async (file) => {
      await waiting;
      return decode(file);
    };
    const { assets, loads } = clipsOf({ [HUM]: { duration: 2 }, [TALK]: { duration: 60, loadMode: 'stream' } }, context);
    const game = gameOf({}, { assets });

    const started = game.start('Level', scene('Level', speaker(HUM, true), speaker(TALK, false)));
    await flush();
    expect(loads).toEqual([HUM]);
    expect(game.current).toBeNull();

    decoded();
    await started;
    // Its one microtask over, as the first frame comes.
    await flush();
    game.update(STEP);
    expect(voicesOf(game)).toEqual(['playing']);
    // Set to stream, and so read by its first play, which no scene waits for.
    expect(loads).toEqual([HUM]);
    game.dispose();
    expect(assets.stats.held).toBe(0);
  });

  it('shared with the scene a switch goes to are read once', async () => {
    const { assets, loads } = clipsOf({ [HUM]: { duration: 2 }, [TALK]: { duration: 2 } }, new FakeContext());
    const next = scene('Next', speaker(HUM, true), speaker(TALK, true));
    const game = gameOf({ Next: next, Empty: scene('Empty') }, { assets });
    await game.start('Level', scene('Level', speaker(HUM, true)));
    await game.go('Next');
    expect(loads).toEqual([HUM, TALK]);

    await game.go('Empty');
    game.update(STEP);
    expect(assets.stats.held).toBe(0);
    game.dispose();
  });

  it('start quiet in a game its host holds before its world is made, and are heard once it goes on', async () => {
    const context = new FakeContext();
    const { assets } = clipsOf({ [HUM]: { duration: 2 } }, context);
    const game = gameOf({}, { assets });
    game.setSuspended(true);
    await game.start('Level', scene('Level', speaker(HUM, true)));
    await flush();
    const audio = assertDefined(audioOf(worldOf(game)), 'its audio');
    expect(audio.voices.map(({ state }) => state)).toEqual(['playing']);
    expect(audio.mixer.rootGain()).toBe(0);
    context.advance(5);

    game.setSuspended(false);
    expect(audio.mixer.rootGain()).toBe(1);
    expect(context.sources.map(({ started }) => started)).toEqual([{ when: 5, offset: 0 }]);
    game.dispose();
  });

  it('go on across a switch in a scene that stays loaded beside it', async () => {
    const { assets } = clipsOf({ [HUM]: { duration: 2 } }, new FakeContext());
    const game = gameOf({ Radio: scene('Radio', speaker(HUM, true)), Next: scene('Next') }, { assets });
    await game.start('Level', scene('Level'));
    await framed(game, game.load('Radio', { additive: true }).activate());
    await flush();
    game.update(STEP);
    expect(voicesOf(game)).toEqual(['playing']);

    await game.go('Next');
    game.update(STEP);

    expect(voicesOf(game)).toEqual(['playing']);
    game.dispose();
  });
});

/*
 * A module registers after the kernel, or before it: audio's rank decides, and
 * puts its mix before the scripts and the behaviours that play through it. It is
 * there for the first hook of the first of them, and for the last one at the end
 * of the world, whose sound goes with the mix a moment later.
 */
describe('audio, which the scripts and the behaviours play through', () => {
  type InOrder = (all: readonly SubsystemDefinition[]) => readonly SubsystemDefinition[];

  it.each<[string, InOrder]>([
    ['after the kernel', (all) => all],
    ['before it', (all) => all.toReversed()],
  ])('is there for the first of them and for the last, registered %s', async (_when, inOrder) => {
    const base = withRunner(gameRegistries());
    const registries = { ...base, subsystems: subsystemsOf(inOrder(base.subsystems.values())) };
    const order = registries.subsystems.values().map(({ id }): string => id);
    expect(order.indexOf('audio')).toBeLessThan(order.indexOf('scripts'));

    const said: string[] = [];
    class Radio extends Behaviour {
      override onAwake() {
        said.push(`awake: ${this.audio.play()?.state}`);
      }

      override onDestroy() {
        this.audio.stop();
        said.push(`destroyed: ${this.audio.playClip(HUM)?.state}`);
      }
    }
    const radio = (): EntityTemplate => withScript(speaker(HUM, false), Radio);
    const [first, second] = [radio(), radio()];
    const { assets, said: warned } = clipsOf({ [HUM]: { duration: 2 } }, new FakeContext());
    const game = gameOf({ Next: scene('Next', second) }, { assets, bundles: bundleOf([first, second]), registries });

    await game.start('Level', scene('Level', first));
    await flush();
    game.update(STEP);
    expect(voicesOf(game)).toEqual(['playing']);

    // Its scene gone, its sound goes with it: what is heard is the next scene's.
    await game.go('Next');
    await flush();
    game.update(STEP);
    const audio = assertDefined(audioOf(worldOf(game)), 'its audio');

    game.dispose();
    await flush();
    expect(audio.voices).toEqual([]);
    expect(assets.stats.held).toBe(0);
    expect(said).toEqual(['awake: pending', 'destroyed: pending', 'awake: pending', 'destroyed: pending']);
    expect(warned).toEqual([]);
  });
});
