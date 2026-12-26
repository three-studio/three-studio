import {
  ASSET_MANIFEST_VERSION,
  PROJECT_FORMAT_VERSION,
  assertDefined,
  cameraType,
  createEmptyScene,
  createEntity,
  createMeshEntity,
  createPrefabInstance,
  createLight,
  createMaterial,
  findComponent,
  instancedId,
  lightType,
  Registry,
  documentsOf,
  meshType,
  type ComponentDefinition,
  type ComponentDoc,
  type ComponentTypeId,
  type EntityTemplate,
  type SchemaField,
  scriptType,
  defaultSettings,
  decodeScene,
  fixedId,
  modelType,
  serializeScene,
  type ProjectFile,
  type SceneDoc,
  type ScriptComponent,
  type Vec3,
  unwrap,
  prefabKind,
  materialKind,
  type AssetKind,
  type LaunchSnapshot,
} from '@three-studio/core';
import {
  AssetCache,
  Behaviour,
  Game,
  NULL_ASSET_RESOLVER,
  ScriptBundle,
  World,
  inputOf,
} from '@three-studio/runtime';
import { Mesh, MeshStandardNodeMaterial, type WebGPURenderer } from 'three/webgpu';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import * as samples from '../../../test/samples/core';
import { relayIn } from '../../../test/samples/runtime';
import { selectDirty, selectUndoLabel } from '../src/services/documents';
import { prefabWith, sceneWith } from '../../core/test/fixtures';
import { serveModels, stubImages } from '../../runtime/test/assetFixtures';
import { addEntityInView, placeAsset } from '../src/commands/placeEntity';
import { currentContext } from '../src/commands/command';
import { deleteSelected, duplicate, save, undo } from '../src/commands/editCommands';
import { keepTuning } from '../src/commands/playCommands';
import { addEntity, reparentSelection } from '../src/commands/sceneCommands';
import { linkedAsset } from '../src/inspector/buildInspector';
import type { PaneExtension } from '../src/inspector/fields';
import { paneEntriesFor } from '../src/inspector/panes';
import { MultiTarget } from '../src/inspector/target';
import type { EditorRegistries } from '../src/registries';
import { defineWindowService } from '../src/services/defineWindowService';
import { scriptsService, type ScriptsService } from '../src/services/scripts';
import type { EditorServices } from '../src/services/services';
import type { PlayAnswer } from '../src/services/windowService';
import { Selection } from '../src/state/selection';
import {
  PlaySession,
  launchSnapshot as snapshotOf,
  playSceneId,
  readPlayInputs as inputsOf,
  type PlayHost,
} from '../src/viewport/PlaySession';
import type { Presentation } from '../src/viewport/Presentation';
import { sampledRegistries } from './registries';
import { StudioTime } from '@three-studio/runtime/time/StudioTime';
import {
  seed,
  testHost,
  testServices,
  type TestHost,
  seedDocuments,
  watchSaves,
} from './services';

const registries = sampledRegistries();

/*
 * What pressing Play does, and what Stop undoes — above all when the game never
 * starts. The Viewport is the only view of the game, so a failed Play that took
 * it over, or that was said only over a game that never came, left the person
 * looking at the scene with nothing to say what had happened.
 */

const SCENE_ID = fixedId('scene', 'window-scene');
const PREFAB_ID = fixedId('asset', 'prefab-under-test');

const project: ProjectFile = {
  version: PROJECT_FORMAT_VERSION,
  name: 'Session',
  engineVersion: '0.1.0',
  startScene: SCENE_ID,
  settings: {},
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A start goes through a few awaits. */
async function until(condition: () => boolean, what: string): Promise<void> {
  for (let turn = 0; turn < 400; turn += 1) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}.`);
}

/** What the session tells the viewport, in order. */
interface StubHost extends PlayHost {
  readonly calls: string[];
}

function stubHost(): StubHost {
  const calls: string[] = [];
  return {
    time: new StudioTime(),
    calls,
    // `null` is what `WorldOptions.renderer` allows for: a scene's analytic sky
    // is skipped without a device.
    renderer: null as unknown as WebGPURenderer,
    gameView: { canvas: new EventTarget(), visible: true, width: 16, height: 9 } as unknown as Presentation,
    gameHost: { show() {}, compile: async () => {} },
    registries: sampledRegistries(),
    assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
    onPlayPressed: () => calls.push('pressed'),
    onPlayStopped: () => calls.push('stopped'),
  };
}


/** Every compile fails, with these errors where the scripts' `build` leaves them. */
function compilesFail(scripts: ScriptsService, errors: string[]): void {
  vi.spyOn(scripts, 'build').mockImplementation(async () => {
    seed(scripts.store, { errors });
    return false;
  });
}

/** Every compile waits: `finish(n, …)` ends the n-th one asked for. */
function compilesHeld(scripts: ScriptsService): { finish: (index: number, compiled: boolean, errors?: string[]) => Promise<void> } {
  const pending: ((compiled: boolean) => void)[] = [];
  vi.spyOn(scripts, 'build').mockImplementation(() => new Promise<boolean>((resolve) => pending.push(resolve)));
  return {
    finish: async (index, compiled, errors = []) => {
      seed(scripts.store, { errors });
      assertDefined(pending[index], `compile ${index}`)(compiled);
      await settle();
    },
  };
}

// The window answers the one scene a script reads from its file.
const BOSS = { id: fixedId('scene', 'boss-scene'), name: 'Boss', path: 'scenes/boss.scene.json', shadowedBy: null };

/** Two main cameras: its own problem, which the first scene does not have. */
function bossScene() {
  const eye = () => createEntity('Eye', [{ ...cameraType.create(), isMain: true }]);
  const scene = sceneWith([eye(), eye()]);
  scene.name = 'Boss';
  return scene;
}

describe('a play session', () => {
  /** The window's services, made anew for each test, Play's among them. */
  let services: EditorServices;
  const toasts = () => services.notifications.store.getState().toasts;
  const toast = (at = 0) => assertDefined(toasts()[at], `toast ${at}`);
  /** What a toast offers first: Show Console, Stop, Keep. */
  const firstAction = (at = 0) => assertDefined(toast(at).actions?.[0], `toast ${at}'s action`);
  /** The host they talk to, which answers Boss's file and remembers each read. */
  let windowHost: TestHost;
  let session: PlaySession | null = null;
  let consoleError: MockInstance<typeof console.error>;

  const playState = () => services.play.store.getState().playState;
  const play = () => services.play.play();
  const stop = () => services.play.stop();
  const facts = () => services.play.store.getState();
  /** The session the test is watching through. */
  const live = () => assertDefined(session, 'the session');
  /** The world it runs. */
  const running = () => assertDefined(live().playWorld, 'the running world');

  /** A session watching the transport, as the viewport builds one. */
  function watching(host: StubHost = stubHost()): StubHost {
    session = new PlaySession(host, services);
    session.watch();
    return host;
  }

  /** The window on its scene, its services made from these registries. */
  function open(registries: EditorRegistries): void {
    windowHost = testHost({
      'project:readScene': serializeScene(registries, bossScene()),
      'project:saveScene': undefined,
    });
    services = testServices({ registries, host: windowHost.bridge });
    services.documents.load(createEmptyScene());
    seed(services.project.store, {
      project,
      sceneId: SCENE_ID,
      scenes: [{ id: SCENE_ID, name: 'Level One', path: 'scenes/level-one.scene.json', shadowedBy: null }],
    });
    const root = createMeshEntity('box');
    seedDocuments(services.assets, prefabKind, new Map([[PREFAB_ID, { ...prefabWith('Crate', [root], root.entity.id), id: PREFAB_ID }]]));
    vi.spyOn(services.assets, 'saveDocument').mockResolvedValue(undefined);
    services.notifications.clear();
  }

  beforeEach(() => {
    open(registries);
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    stop();
    session?.dispose();
    session = null;
    vi.restoreAllMocks();
  });

  describe('a Play that fails', () => {
    it('says a compile failure in a toast, and gives the view back', async () => {
      compilesFail(scriptsService.of(services), ['Player.ts(3,1): error TS1005', 'Enemy.ts(9,4): error TS2304']);
      const host = watching();

      play();
      await until(() => playState() === 'stopped', 'the stop');

      expect(toasts()).toHaveLength(1);
      expect(toasts()[0]).toMatchObject({
        kind: 'error',
        title: 'Scripts did not compile',
        description: '2 errors, listed in the Console.',
      });
      expect(toast().actions).toEqual([
        { label: 'Show Console', primary: true, onClick: expect.any(Function) },
      ]);
      // Neither of the two places that used to say it: the whole view, or the
      // problems box over a game that never came.
      expect(services.viewport.store.getState().rendererError).toBeNull();
      expect(facts().warnings).toEqual([]);
      expect(host.calls).toEqual(['pressed', 'stopped']);
    });

    it('counts one error as one', async () => {
      compilesFail(scriptsService.of(services), ['Player.ts(3,1): error TS1005']);
      watching();

      play();
      await until(() => playState() === 'stopped', 'the stop');

      expect(toast().description).toBe('1 error, listed in the Console.');
    });

    it('says a start that throws, and leaves the stack to the Console', async () => {
      // Leaving Prefab Mode saves, and it is the first thing a start does: a save
      // that fails is a start that throws before anything else has run.
      const cause = new Error('the prefab could not be saved');
      vi.spyOn(services.assets, 'saveDocument').mockRejectedValue(cause);
      await services.documents.openPrefab(PREFAB_ID);
      compilesFail(scriptsService.of(services), []);
      const host = watching();

      play();
      await until(() => playState() === 'stopped', 'the stop');

      expect(toasts()).toHaveLength(1);
      expect(toasts()[0]).toMatchObject({
        kind: 'error',
        title: 'The game could not start',
        description: 'Error: the prefab could not be saved',
      });
      expect(toast().actions).toEqual([
        { label: 'Show Console', primary: true, onClick: expect.any(Function) },
      ]);
      expect(consoleError).toHaveBeenCalledWith('[play] The game could not start:', cause);
      expect(services.viewport.store.getState().rendererError).toBeNull();
      expect(facts().warnings).toEqual([]);
      expect(host.calls).toEqual(['pressed', 'stopped']);
    });

    it('keeps one failure toast, and the next press takes it away at once', async () => {
      compilesFail(scriptsService.of(services), ['Player.ts(3,1): error TS1005']);
      watching();
      play();
      await until(() => playState() === 'stopped', 'the first stop');
      play();
      await until(() => playState() === 'stopped', 'the second stop');

      expect(toasts()).toHaveLength(1);

      compilesHeld(scriptsService.of(services));
      play();

      // Before anything is awaited: the toast is about a Play this press replaces.
      expect(toasts()).toEqual([]);
    });

    it('says nothing for a start nobody waits for any more', async () => {
      const compiles = compilesHeld(scriptsService.of(services));
      watching();

      play();
      stop();
      await compiles.finish(0, false, ['Player.ts(3,1): error TS1005']);

      expect(playState()).toBe('stopped');
      expect(toasts()).toEqual([]);
      expect(facts().warnings).toEqual([]);
    });

    it('leaves the Play pressed last to say how it ended', async () => {
      // Play, Stop, Play, all during the first compile: that compile failing is
      // about a Play that has been replaced, and must neither stop the second nor
      // say anything.
      const compiles = compilesHeld(scriptsService.of(services));
      watching();

      play();
      stop();
      play();
      await compiles.finish(0, false, ['Player.ts(3,1): error TS1005']);

      expect(playState()).toBe('playing');
      expect(toasts()).toEqual([]);

      await compiles.finish(1, false, ['Player.ts(3,1): error TS1005']);
      await until(() => playState() === 'stopped', 'the stop');

      expect(toasts()).toHaveLength(1);
    });

    it('offers the Console, where the details are', async () => {
      compilesFail(scriptsService.of(services), ['Player.ts(3,1): error TS1005']);
      watching();
      play();
      await until(() => playState() === 'stopped', 'the stop');
      const before = services.ui.store.getState().consoleRequests;

      firstAction().onClick();

      expect(services.ui.store.getState().consoleRequests).toBe(before + 1);
    });
  });

  describe('what the session tells the viewport', () => {
    it('tells it of the press before anything is awaited, once a press, and of the stop', async () => {
      // From the press the view's pointer is the game's: the fly controls and the
      // handles go then, not once the world has arrived — the edit image is
      // still on screen for the whole start, to be pressed on.
      const compiles = compilesHeld(scriptsService.of(services));
      const host = watching();

      play();
      expect(host.calls).toEqual(['pressed']);

      // Pausing and resuming is no press.
      services.play.togglePause();
      services.play.togglePause();
      expect(host.calls).toEqual(['pressed']);

      stop();
      play();
      expect(host.calls).toEqual(['pressed', 'stopped', 'pressed']);

      await compiles.finish(0, false);
      await compiles.finish(1, false);
    });
  });

  /**
   * What a start that runs to a real world needs of the browser: `Input` listens
   * on `window`, on `document` and on the game's canvas, which event targets stand
   * in for.
   */
  function standInForTheBrowser(): void {
    Object.assign(globalThis, {
      window: new EventTarget(),
      document: new EventTarget(),
    });
  }

  /** Taken back down: a global left behind is one this file wrote for another file to find. */
  function takeTheBrowserBack(): void {
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
  }

  const GO_TO_BOSS = fixedId('asset', 'script-go-to-boss');

  /** Moves to Boss from its first frame, as a menu's Start button would. */
  class GoToBoss extends Behaviour {
    /** What the script names Boss by: its name, unless a test hands it the id. */
    static target = 'Boss';
    private asked = false;

    override onUpdate() {
      if (this.asked) return;
      this.asked = true;
      void this.scenes?.go(GoToBoss.target);
    }
  }

  /**
   * A browser whose project holds Boss beside the window's scene, for the
   * describe that calls this: the hooks are its own. What comes back says every
   * path the window asked its host to read.
   */
  function withBoss(): () => unknown[] {
    beforeAll(() => standInForTheBrowser());

    afterAll(takeTheBrowserBack);

    beforeEach(() => {
      seed(services.project.store, {
        scenes: [{ id: SCENE_ID, name: 'Level One', path: 'scenes/level-one.scene.json', shadowedBy: null }, BOSS],
      });
      // Compiled, with nothing to import: a test puts its classes in the service's state.
      vi.spyOn(scriptsService.of(services), 'build').mockResolvedValue(true);
    });

    afterEach(() => {
      GoToBoss.target = 'Boss';
    });

    return () => windowHost.invoked.flatMap(([name, args]) => (name === 'project:readScene' ? [args[0]] : []));
  }

  /** The document becomes one entity whose script moves to Boss from its first frame. */
  function directedToBoss(): void {
    seed(scriptsService.of(services).store, { bundle: new ScriptBundle(new Map([[GO_TO_BOSS, GoToBoss]])) });
    const director: ScriptComponent = { ...scriptType.create(), assetId: GO_TO_BOSS };
    services.documents.load(sceneWith([createEntity('Director', [director])]));
  }

  /*
   * What a module has to do before a game can start — compile what its scenes
   * run — is asked of its service in the window, and what comes of it goes to the
   * game by kind. The session knows no module, nor what it hands over.
   */
  describe('what Play waits for', () => {
    withBoss();

    const SERVICES = [fixedId('windowService', 'first'), fixedId('windowService', 'second')];

    /** The window again, with two modules' services: each answers Play so, or has nothing to say of it. */
    function openWith(...answers: readonly (() => Promise<PlayAnswer>)[]): void {
      const modules = sampledRegistries();
      SERVICES.forEach((id, index) => {
        const beforePlay = answers[index];
        modules.windowServices.register(defineWindowService({ id, create: () => (beforePlay === undefined ? {} : { beforePlay }) }));
      });
      open(modules);
      vi.spyOn(scriptsService.of(services), 'build').mockResolvedValue(true);
    }

    it('is asked of every service at once, and the game is handed what each gives, by its kind', async () => {
      let asked = 0;
      let letGo = (): void => {};
      const both = new Promise<void>((resolve) => (letGo = resolve));
      const gives = (kind: AssetKind, bundle: unknown) => async (): Promise<PlayAnswer> => {
        asked += 1;
        if (asked === 2) letGo();
        await both;
        return { ok: true, kind, bundle };
      };
      openWith(gives('sample.signal', 'signals'), gives('sample.tuning', 'tunings'));
      watching();

      play();
      await until(() => session?.playWorld != null, 'the world');

      expect(running().bundles.get('sample.signal')).toBe('signals');
      expect(running().bundles.get('sample.tuning')).toBe('tunings');
    });

    it('starts nothing when one refuses, which is said in its own words', async () => {
      openWith(
        async () => ({ ok: true, kind: 'sample.signal', bundle: 'signals' }),
        async () => ({ ok: false, title: 'Tunings are out of tune', description: 'Two of them.' }),
      );
      const host = watching();

      play();
      await until(() => playState() === 'stopped', 'the stop');

      expect(toasts()).toMatchObject([
        { kind: 'error', title: 'Tunings are out of tune', description: 'Two of them.', actions: [{ label: 'Show Console', primary: true }] },
      ]);
      expect(host.calls).toEqual(['pressed', 'stopped']);
      expect(session?.playWorld).toBeNull();
    });

    it('says nothing of a refusal that comes once Play was stopped', async () => {
      let refuse = (): void => {};
      openWith(
        () => new Promise((resolve) => (refuse = () => resolve({ ok: false, title: 'Too late', description: '' }))),
      );
      watching();

      play();
      stop();
      refuse();
      await settle();

      expect(toasts()).toEqual([]);
      expect(playState()).toBe('stopped');
    });

    it('is a game that could not start when one throws', async () => {
      const cause = new Error('no signal');
      openWith(() => Promise.reject(cause));
      watching();

      play();
      await until(() => playState() === 'stopped', 'the stop');

      expect(toasts()).toMatchObject([{ title: 'The game could not start', description: 'Error: no signal' }]);
      expect(consoleError).toHaveBeenCalledWith('[play] The game could not start:', cause);
    });
  });

  describe('the game’s part of the viewport’s frame', () => {
    withBoss();

    it('runs a frame while playing, one fixed step at a Step, and only what was asked while paused', async () => {
      const host = watching();
      play();
      await until(() => session?.playWorld != null, 'the world');
      const playing = assertDefined(session, 'the session');
      const world = assertDefined(playing.playWorld, 'the world');
      const update = vi.spyOn(Game.prototype, 'update');
      const reconcile = vi.spyOn(Game.prototype, 'reconcile');

      playing.advance(0.02);
      expect(update.mock.calls).toEqual([[0.02]]);

      services.play.togglePause();
      playing.advance(0.02);
      expect(update).toHaveBeenCalledTimes(1);
      expect(reconcile).toHaveBeenCalledTimes(1);

      const elapsed = host.time.elapsed;
      services.play.requestStep();
      playing.advance(0.02);
      expect(update.mock.calls).toEqual([[0.02], [world.fixedStep]]);
      expect(reconcile).toHaveBeenCalledTimes(1);
      expect(host.time.elapsed - elapsed).toBeCloseTo(world.fixedStep, 9);
    });

    it('holds the game while paused, a pause pressed before there was one included', async () => {
      const held = vi.spyOn(World.prototype, 'setSuspended');
      const compiles = compilesHeld(scriptsService.of(services));
      watching();
      play();
      services.play.togglePause();
      await compiles.finish(0, true);
      await until(() => session?.playWorld != null, 'the world');
      expect(held.mock.calls).toEqual([[true]]);

      services.play.togglePause();
      services.play.togglePause();
      expect(held.mock.calls).toEqual([[true], [false], [true]]);
    });
  });

  describe('the problems over the game', () => {
    const reads = withBoss();

    it('are the running scene’s from its first frame, and gone at Stop', async () => {
      // The document is an empty scene: no camera, no light.
      watching();

      play();
      await until(() => live().playWorld !== null, 'the world');
      const world = running();

      expect(world.warnings.length).toBeGreaterThan(0);
      expect(facts().warnings).toEqual(world.warnings);

      stop();

      expect(facts().warnings).toEqual([]);
    });

    it('follow a script to the scene it moves to', async () => {
      directedToBoss();
      watching();
      play();
      await until(() => live().playWorld !== null, 'the first world');
      const first = running();

      // The frame loop's own call, which runs the script's first update.
      first.frame(1 / 60);
      const entry = first.activeScene;
      await until(() => first.activeScene !== null && first.activeScene !== entry, 'Boss');
      // One world for the whole game: Boss loads into it.
      expect(live().playWorld).toBe(first);
      const boss = first;

      expect(reads()).toEqual([BOSS.path]);
      expect(boss.warnings.some((warning) => warning.includes('2 cameras are marked main'))).toBe(true);
      // What Boss found while it was built, which its `onWarning` never hears —
      // and none of the first scene's.
      expect(facts().warnings).toEqual(boss.warnings);
    });

    it('plays a mesh with the shared material it links', async () => {
      const STONE = fixedId('asset', 'stone');
      const cube = createEntity('Cube', [{ ...meshType.create(), materialId: STONE }]);
      services.documents.load(sceneWith([cube]));
      seedDocuments(services.assets, materialKind, new Map([[STONE, createMaterial('#c08040')]]));
      watching();

      play();
      await until(() => live().playWorld !== null, 'the world');

      const colours: string[] = [];
      running().scene.traverse((object) => {
        if (object instanceof Mesh && object.material instanceof MeshStandardNodeMaterial) colours.push(object.material.color.getHexString());
      });
      expect(colours).toEqual(['c08040']);
    });

    it('takes a running game down once when the session goes', async () => {
      // The host owns the world: taking both down freed what a subsystem held
      // twice, and Rapier throws on the second.
      watching();
      play();
      await until(() => live().playWorld !== null, 'the world');

      expect(() => live().dispose()).not.toThrow();
      expect(live().playWorld).toBeNull();
      session = null;
    });
  });

  describe('the keys the game hears', () => {
    /*
     * Only those typed into its canvas. The game used to hear every key the page
     * received, and the editor is the same page: a space typed in the Console
     * during Play made the player jump, and never reached the field, since the
     * game keeps Space from the browser.
     */
    withBoss();

    /** A key pressed, as `Input` reads it — cancelable, so what the game keeps from the page shows. */
    function press(code: string, type = 'keydown'): Event {
      return Object.assign(new Event(type, { cancelable: true }), {
        code,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
      });
    }

    function hearsItsCanvasAlone(world: World, canvas: EventTarget): void {
      const input = inputOf(world);
      const space = press('Space');
      window.dispatchEvent(press('KeyW'));
      window.dispatchEvent(space);
      expect(input?.isDown('KeyW')).toBe(false);
      expect(input?.isDown('Space')).toBe(false);
      expect(space.defaultPrevented).toBe(false);

      canvas.dispatchEvent(press('KeyW'));
      expect(input?.isDown('KeyW')).toBe(true);
      // Let go: the game keeps one `Input` across its scenes, and a key held
      // through a switch is still held in the next one.
      canvas.dispatchEvent(press('KeyW', 'keyup'));
    }

    it('are the ones typed into its canvas, in every scene it plays', async () => {
      directedToBoss();
      const host = watching();
      play();
      await until(() => live().playWorld !== null, 'the first world');
      const first = running();

      hearsItsCanvasAlone(first, host.gameView.canvas);

      // The frame loop's own call, which runs the script's first update.
      first.frame(1 / 60);
      const entry = first.activeScene;
      await until(() => first.activeScene !== null && first.activeScene !== entry, 'Boss');
      // One world for the whole game: Boss loads into it.
      expect(live().playWorld).toBe(first);

      hearsItsCanvasAlone(running(), host.gameView.canvas);
    });
  });

  describe('the id of the scene a running game asked for', () => {
    /*
     * What the runtime calls a scene is whatever it was asked for: Play adopts its
     * first scene by its name, the project's loading scene is an id, and a
     * script's `go` passes on what the script named. Published as it was asked
     * for, the play bar would print an id for some scenes and a name for others.
     * It is resolved into an id by the rule the scene source reads with, and the
     * name comes from the scene list.
     */
    const LEVEL_ONE = { id: SCENE_ID, name: 'Level One', path: 'scenes/level-one.scene.json', shadowedBy: null };
    const entry = { id: SCENE_ID, name: 'Level One', scene: createEmptyScene() };

    it('is the entry’s by its id or its name, and another scene’s by its id or its name', () => {
      const scenes = [LEVEL_ONE, BOSS];

      expect(playSceneId(entry, scenes, SCENE_ID)).toBe(SCENE_ID);
      expect(playSceneId(entry, scenes, 'Level One')).toBe(SCENE_ID);
      expect(playSceneId(entry, scenes, BOSS.id)).toBe(BOSS.id);
      expect(playSceneId(entry, scenes, 'Boss')).toBe(BOSS.id);
    });

    it('is nothing for a scene the project does not have', () => {
      expect(playSceneId(entry, [LEVEL_ONE, BOSS], 'Nowhere')).toBeNull();
    });

    it('is the entry’s for its name, as the source answers from the entry, with another file of that name first', () => {
      // Two folders under `scenes/` can each hold a file of one name; the source
      // reads the entry for it all the same.
      const elsewhere = {
        id: fixedId('scene', 'elsewhere'),
        name: 'Level One',
        path: 'scenes/old/level-one.scene.json',
        shadowedBy: null,
      };

      expect(playSceneId(entry, [elsewhere, LEVEL_ONE, BOSS], 'Level One')).toBe(SCENE_ID);
    });
  });

  describe('the scene the game runs', () => {
    withBoss();

    const runningScene = () => facts().runningScene;

    it('is the window’s from the press, then each scene the game moves to, and nothing at Stop', async () => {
      directedToBoss();
      const compiles = compilesHeld(scriptsService.of(services));
      watching();
      expect(runningScene()).toBeNull();

      // Before anything is awaited: what starts is named while it starts.
      play();
      expect(runningScene()).toBe(SCENE_ID);

      await compiles.finish(0, true);
      await until(() => live().playWorld !== null, 'the first world');
      const first = running();
      expect(runningScene()).toBe(SCENE_ID);

      // The frame loop's own call, which runs the script's first update: Boss, by its name.
      first.frame(1 / 60);
      const entry = first.activeScene;
      await until(() => first.activeScene !== null && first.activeScene !== entry, 'Boss');
      // One world for the whole game: Boss loads into it.
      expect(live().playWorld).toBe(first);
      expect(runningScene()).toBe(BOSS.id);

      stop();
      expect(runningScene()).toBeNull();
    });

    it('is Boss’s id when a script names Boss by its id', async () => {
      GoToBoss.target = BOSS.id;
      directedToBoss();
      watching();
      play();
      await until(() => live().playWorld !== null, 'the first world');
      const first = running();

      first.frame(1 / 60);
      const entry = first.activeScene;
      await until(() => first.activeScene !== null && first.activeScene !== entry, 'Boss');
      // One world for the whole game: Boss loads into it.
      expect(live().playWorld).toBe(first);

      expect(runningScene()).toBe(BOSS.id);
    });

    it('is nothing after a start that failed', async () => {
      compilesFail(scriptsService.of(services), ['Player.ts(3,1): error TS1005']);
      watching();

      play();
      await until(() => playState() === 'stopped', 'the stop');

      expect(runningScene()).toBeNull();
    });
  });

  describe('what the game has shown', () => {
    beforeAll(() => standInForTheBrowser());
    afterAll(takeTheBrowserBack);

    beforeEach(() => {
      // What a session before this one left: the press is what clears it.
      services.play.setGameShown(true);
    });

    const gameShown = () => facts().gameShown;

    it('is nothing from the press until the frame loop has drawn the game, and nothing at Stop', async () => {
      const compiles = compilesHeld(scriptsService.of(services));
      watching();

      play();
      expect(gameShown()).toBe(false);

      // Drawn before there is a world: the loop had nothing to draw.
      live().gameDrawn();
      expect(gameShown()).toBe(false);

      await compiles.finish(0, true);
      await until(() => live().playWorld !== null, 'the world');
      expect(gameShown()).toBe(false);

      live().gameDrawn();
      expect(gameShown()).toBe(true);

      stop();
      expect(gameShown()).toBe(false);
    });

    it('is nothing after a start that failed', async () => {
      compilesFail(scriptsService.of(services), ['Player.ts(3,1): error TS1005']);
      watching();

      play();
      live().gameDrawn();
      await until(() => playState() === 'stopped', 'the stop');

      expect(gameShown()).toBe(false);
    });
  });

  
  describe('what a launch sends while the editor plays', () => {
    const launchSnapshot = () => snapshotOf(services);
    const readPlayInputs = () => inputsOf(services);
    const materialsOf = ({ libraries }: LaunchSnapshot) => documentsOf(libraries, materialKind);

    it('is what Play started from, until Stop', async () => {
      // The compile held open, so Play stays at the point where it has taken its
      // inputs and nothing has run yet: no renderer is needed to get there.
      let finishBuild: (compiled: boolean) => void = () => {};
      vi.spyOn(scriptsService.of(services), 'build').mockImplementation(
        () => new Promise<boolean>((resolve) => (finishBuild = resolve)),
      );
      watching();

      play();
      await Promise.resolve();
      const atPress = launchSnapshot();
      // The document itself, with no copy taken at the press: the scene lock
      // holds it still until Stop.
      const scene = services.documents.content();
      expect(atPress.entry.scene).toBe(scene);

      // The scene is locked during Play: an entity added now is refused, and the
      // document stays the one Play started from.
      const refused = vi.spyOn(console, 'error').mockImplementation(() => {});
      addEntity(services.documents, createMeshEntity('box'));
      refused.mockRestore();
      expect(services.documents.content()).toBe(scene);

      // What Play still lets change is the asset tables. A material written now
      // is in what Play would run, and not in what a launch sends, which keeps
      // the table from the press.
      const LATER = fixedId('asset', 'material-written-during-play');
      seedDocuments(services.assets, materialKind, new Map(services.assets.library(materialKind).documents).set(LATER, createMaterial('#ff0000')));
      expect(materialsOf(readPlayInputs()).get(LATER)).toBeDefined();
      expect(materialsOf(launchSnapshot()).get(LATER)).toBeUndefined();
      expect(launchSnapshot().libraries).toBe(atPress.libraries);
      expect(launchSnapshot().entry.scene).toBe(atPress.entry.scene);

      stop();
      expect(materialsOf(launchSnapshot()).get(LATER)).toBeDefined();
      expect(launchSnapshot().entry.scene).toBe(services.documents.content());

      finishBuild(false);
      await Promise.resolve();
    });

    it('is the document again when Stop comes while Prefab Mode is being left', async () => {
      // Play leaves Prefab Mode before it reads anything, and leaving saves. A
      // Stop pressed during that save is handled before Play has taken its
      // inputs, so nothing after it would clear what Play then takes.
      let finishSave: () => void = () => {};
      vi.spyOn(services.assets, 'saveDocument').mockImplementation(
        () => new Promise<void>((resolve) => (finishSave = resolve)),
      );
      vi.spyOn(scriptsService.of(services), 'build').mockImplementation(() => new Promise<boolean>(() => {}));
      await services.documents.openPrefab(PREFAB_ID);
      watching();

      play();
      stop();
      finishSave();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(services.documents.store.getState().prefabs).toHaveLength(0);
      addEntity(services.documents, createMeshEntity('box'));
      expect(launchSnapshot().entry.scene).toBe(services.documents.content());
    });
  });

  describe('Stop, by the document’s identity', () => {
    /*
     * Stop used to put back a copy of the document taken at the press, every
     * time: every entity a new object, and the edit view, the Hierarchy and the
     * Inspector all told the whole document had changed. The documents refuse
     * every change from the press to Stop, so Stop puts nothing back.
     */
    it('leaves the document it finds alone, and nothing re-reads it', async () => {
      const compiles = compilesHeld(scriptsService.of(services));
      watching();
      const scene = services.documents.content();
      const since = services.documents.changesSince(0).revision;
      const structure = services.documents.store.getState().structureRevision;

      play();
      stop();
      await compiles.finish(0, false);

      expect(services.documents.content()).toBe(scene);
      const changes = services.documents.changesSince(since);
      expect(changes.entities).not.toBe('*');
      expect(changes.entities).toEqual(new Set());
      expect(changes.environment).toBe(false);
      expect(services.documents.store.getState().structureRevision).toBe(structure);
      expect(consoleError).not.toHaveBeenCalled();
    });
  });

  describe('the scene the game plays', () => {
    /*
     * A copy, never the document. A property's value is the scene's own — a
     * `vec3` is an array. Handed the document, a script wrote the editor's scene:
     * silently while it had not been edited since it was opened, and with a
     * `TypeError` that disabled the script once immer had frozen it, where the
     * same script works in the exported player. Its entity it reaches through a
     * handle, whose name it reads and has no way to write.
     */
    const MOVER = fixedId('asset', 'script-mover');
    const ORIGIN: Vec3 = [0, 0, 0];
    /** What the script saw itself do. */
    const record: { started: boolean; name: string; frames: number; offset: number[] } = {
      started: false,
      name: '',
      frames: 0,
      offset: [],
    };

    /** Reads its entity's name as it starts, and moves its own offset every frame. */
    class Mover extends Behaviour {
      static override properties = { offset: { type: 'vec3' as const, default: ORIGIN } };
      offset: Vec3 = [0, 0, 0];

      override onStart() {
        record.started = true;
        record.name = this.entity.name;
      }

      override onUpdate() {
        this.offset[0] += 1;
        record.frames += 1;
        record.offset = [...this.offset];
      }
    }

    beforeAll(() => standInForTheBrowser());
    afterAll(takeTheBrowserBack);

    beforeEach(() => {
      vi.spyOn(scriptsService.of(services), 'build').mockResolvedValue(true);
      seed(scriptsService.of(services).store, { bundle: new ScriptBundle(new Map([[MOVER, Mover]])) });
      Object.assign(record, { started: false, name: '', frames: 0, offset: [] });
    });

    /** The scene as a file opens it — read, so never produced by immer and not frozen — and a copy of it. */
    function opened(): SceneDoc {
      const script: ScriptComponent = { ...scriptType.create(), assetId: MOVER, props: { offset: [1, 2, 3] } };
      const scene = sceneWith([createEntity('Mover', [script])]);
      services.documents.load(unwrap(decodeScene(registries, serializeScene(registries, scene)), 'Scene file'));
      return structuredClone(services.documents.content());
    }

    async function playThreeFrames(): Promise<void> {
      watching();
      play();
      await until(() => live().playWorld !== null, 'the world');
      const world = running();
      for (let frame = 0; frame < 3; frame += 1) world.frame(1 / 60);
    }

    it('is a copy: what a script writes stays in the game', async () => {
      const authored = opened();
      const scene = services.documents.content();
      expect(Object.isFrozen(scene.entities)).toBe(false);

      await playThreeFrames();

      expect(record).toMatchObject({ started: true, name: 'Mover' });
      expect(record.frames).toBeGreaterThan(0);
      expect(record.offset[0]).toBe(1 + record.frames);
      expect(services.documents.content()).toBe(scene);
      expect(services.documents.content()).toEqual(authored);

      stop();
      expect(services.documents.content()).toBe(scene);
      expect(services.documents.content()).toEqual(authored);
    });

    it('is a copy a script can write, even of a document immer has frozen', async () => {
      opened();
      const id = assertDefined([...services.documents.content().entities.keys()][0], 'the mover');
      services.documents.mutate(
        'Move',
        (draft) => void (assertDefined(draft.entities.get(id), 'the mover').transform.position[0] = 5),
      );
      expect(Object.isFrozen(services.documents.content().entities.get(id))).toBe(true);

      await playThreeFrames();

      expect(record).toMatchObject({ started: true, name: 'Mover' });
      expect(facts().warnings.some((warning) => warning.includes('failed in'))).toBe(false);
      expect(services.documents.content().entities.get(id)?.name).toBe('Mover');
    });
  });

  describe('an edit tried during Play, then Stop', () => {
    /*
     * What the scene lock is for. Every surface used to edit the scene while the
     * game ran, and Stop put back the copy taken at the press while keeping the
     * history: an Undo after Stop applied patches made against a document the
     * copy never was, and the scene read as unsaved, or saved, for edits nobody
     * could see any more.
     */
    it('leaves the history, the revision and the unsaved state exactly as they were before Play', async () => {
      const compiles = compilesHeld(scriptsService.of(services));
      const a = createMeshEntity('box');
      const b = createMeshEntity('sphere');
      services.documents.load(sceneWith([a, b]));
      services.documents.mutate(
        'Move',
        (draft) => void (assertDefined(draft.entities.get(a.entity.id), 'the box').transform.position[0] = 3),
      );
      services.documents.select([a.entity.id]);
      seed(services.assets.store, {
        manifest: {
          version: ASSET_MANIFEST_VERSION,
          folders: [],
          refused: [],
          assets: [
            {
              id: PREFAB_ID,
              name: 'Crate',
              kind: 'prefab',
              path: 'assets/Crate.prefab.json',
              folder: '',
              sizeBytes: 1,
              modifiedAt: 0,
              importedAt: 0,
              hash: '',
              settings: defaultSettings(registries, 'prefab'),
              importedPath: null,
            },
          ],
        },
      });
      const { content: scene, past, future, revision, savedRevision } = services.documents.store.getState().scene;
      const dirty = selectDirty(services.documents.store.getState());
      watching();

      play();
      deleteSelected.run(currentContext(registries, services));
      duplicate.run(currentContext(registries, services));
      undo.run(currentContext(registries, services));
      services.documents.mutate('Probe', (draft) => void (assertDefined(draft.entities.get(a.entity.id), 'the box').name = 'Probed'));
      addEntityInView(registries, services, createMeshEntity('box'));
      placeAsset(registries.assetKindViews, currentContext(registries, services), PREFAB_ID, { point: [0, 0, 0] });
      const selected = Selection.of([b.entity.id], services.documents.expanded().scene);
      reparentSelection(services.documents, services.notifications, selected, a.entity.id);
      expect(toasts().map((toast) => toast.title)).toEqual(['Stop the game to edit the scene']);

      stop();
      await compiles.finish(0, false);

      expect(services.documents.content()).toBe(scene);
      expect(services.documents.store.getState().scene.past).toBe(past);
      expect(services.documents.store.getState().scene.future).toBe(future);
      expect(services.documents.store.getState().scene.revision).toBe(revision);
      expect(services.documents.store.getState().scene.savedRevision).toBe(savedRevision);
      expect(selectDirty(services.documents.store.getState())).toBe(dirty);
      expect(toasts()).toEqual([]);

      services.documents.undo();
      expect(services.documents.content().entities.get(a.entity.id)?.transform.position[0]).toBe(0);
      services.documents.redo();
      expect(services.documents.content().entities.get(a.entity.id)?.transform.position[0]).toBe(3);
    });
  });

  describe('Save during Play', () => {
    /** Each scene save the window asked of its host: the file, then what it wrote there. */
    const saves = () => windowHost.invoked.flatMap(([name, args]) => (name === 'project:saveScene' ? [args] : []));

    beforeEach(() => {
      seed(services.project.store, {
        summary: { name: 'Session', path: '/projects/Session', lastOpenedAt: 1 },
        scenePath: 'scenes/level-one.scene.json',
      });
    });


    it('writes the document Play started from, which reads as saved after Stop', async () => {
      const compiles = compilesHeld(scriptsService.of(services));
      services.documents.mutate('Add', (draft) => void (draft.name = 'Edited before Play'));
      expect(selectDirty(services.documents.store.getState())).toBe(true);
      const scene = services.documents.content();
      watching();

      play();
      save.run(currentContext(registries, services));
      await until(() => saves().length === 1 && !services.project.store.getState().saving, 'the save');

      expect(saves()).toEqual([['scenes/level-one.scene.json', serializeScene(registries, scene)]]);

      stop();
      await compiles.finish(0, false);

      expect(selectDirty(services.documents.store.getState())).toBe(false);
      expect(services.documents.content()).toBe(scene);
    });
  });

  describe('the window’s loaded files', () => {
    beforeAll(() => {
      standInForTheBrowser();
    });

    afterAll(takeTheBrowserBack);

    beforeEach(() => {
      // Compiled, with nothing to import.
      vi.spyOn(scriptsService.of(services), 'build').mockResolvedValue(true);
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('are what Play draws: the game holds the edit view’s model while it runs, and gives it back at Stop', async () => {
      stubImages();
      const server = await serveModels();
      const CHAIR = fixedId('asset', 'chair');
      const assets = new AssetCache(registries, {
        resolver: { url: (id) => (id === CHAIR ? server.url('chair.gltf') : null) },
        idleBudgetBytes: 0,
      });
      // The edit view's hold, as the viewport's binder takes it.
      const editView = assets.holdModel(CHAIR, null);
      await editView.object;
      services.documents.load(sceneWith([createEntity('Chair', [{ ...modelType.create(), assetId: CHAIR }])]));
      const played = new PlaySession({ ...stubHost(), assets }, services);
      session = played;
      played.watch();

      play();
      await until(() => played.playWorld !== null, 'the world');
      // Nothing parsed twice: the game draws the file the edit view holds. Held
      // three times: the edit view, the game's scene from its read to its
      // unload, and the object that draws it in the game.
      expect(server.requests('chair.gltf')).toBe(1);
      expect(assets.stats).toEqual({ entries: 1, held: 3, idleBytes: 0 });

      stop();
      expect(assets.stats).toEqual({ entries: 1, held: 1, idleBytes: 0 });
      editView.dispose();
    });
  });

  /*
   * The Inspector tunes the running game during Play: a tunable row's value goes
   * into the running world's document, its own copy, and to the play service,
   * never to the window's document, which the scene lock holds still until Stop.
   * The running world takes it at its next pass, at the end of a frame; no
   * viewport runs frames here, so a test reconciles where a frame would.
   */
  describe('tuning the running game', () => {
    withBoss();

    /** An entity with a Relay of gain 1, which the world's subsystem holds. */
    const mast = (name = 'Mast'): EntityTemplate => createEntity(name, [samples.relayType.create()]);

    function componentOf<T extends ComponentDoc['type']>(template: EntityTemplate, type: T) {
      const found = template.components.find((component): component is Extract<ComponentDoc, { type: T }> => component.type === type);
      if (!found) throw new Error(`"${template.entity.name}" has no ${type}.`);
      return found;
    }

    /** The gain the template's relay runs at. */
    const gainOf = (world: World, template: EntityTemplate) => relayIn(world, template.entity.id)?.relay.tuning.gain;

    /** A session watching the transport, and the world Play starts. */
    async function playing(): Promise<World> {
      if (!session) watching();
      play();
      await until(() => session?.playWorld != null, 'the world');
      return running();
    }

    const tune = (template: EntityTemplate, value: number) =>
      services.play.tuneComponentField(template.entity.id, componentOf(template, 'sample.relay'), ['tuning', 'gain'], value);

    it('changes the running relay, and nothing in the document', async () => {
      const tower = mast();
      services.documents.load(sceneWith([tower]));
      const world = await playing();
      const revision = services.documents.store.getState().scene.revision;

      tune(tower, 5);
      world.reconcile();

      expect(gainOf(world, tower)).toBe(5);
      expect(services.documents.store.getState().scene.revision).toBe(revision);
      stop();
      expect(consoleError.mock.calls.flat().some((line) => String(line).includes('round the lock'))).toBe(false);
    });

    it('waits for no frame while paused: the running world takes it at the pass the paused viewport runs', async () => {
      const tower = mast();
      services.documents.load(sceneWith([tower]));
      const world = await playing();
      services.play.togglePause();

      tune(tower, 5);
      expect(gainOf(world, tower)).toBe(1);
      world.reconcile();

      expect(gainOf(world, tower)).toBe(5);
    });

    it('plays a linked asset with the values tuned on it', async () => {
      const SLOW = fixedId('asset', 'slow');
      const slow = { ...samples.tuningOf(null), gain: 0.05 };
      const save = vi.fn(async () => {});
      seedDocuments(services.assets, samples.tuningKind, new Map([[SLOW, slow]]));
      watchSaves(services.assets).on(samples.tuningKind, save);
      const tower = mast();
      const relay = componentOf(tower, 'sample.relay');
      relay.tuningId = SLOW;
      services.documents.load(sceneWith([tower]));
      const world = await playing();
      const handed = vi.spyOn(world, 'setAssetValues');

      const linked = assertDefined(linkedAsset(registries, services.play, relay, ['tuning', 'gain']), 'the link');
      services.play.tuneLinkedAsset(linked.kind, linked.assetId, linked.path, 0);

      expect(handed).toHaveBeenCalledWith(SLOW, { ...slow, gain: 0 });
      expect(save).not.toHaveBeenCalled();
    });

    it('puts a component whose field any type marks tunable into the running game', async () => {
      // A Light whose intensity tunes: nothing in the editor names it.
      const intensity: SchemaField = { ...assertDefined(lightType.schema['intensity'], 'the light’s intensity'), tunable: true };
      const tunedLight = { ...lightType, schema: { ...lightType.schema, intensity } };
      const components = new Registry<ComponentTypeId, ComponentDefinition>('component type');
      components.register(tunedLight satisfies ComponentDefinition);
      const lamp = createEntity('Lamp', [createLight('point')]);
      const light = componentOf(lamp, 'light');
      services.documents.load(sceneWith([lamp]));
      const world = await playing();
      const put = vi.spyOn(world, 'putComponent');

      const rows = paneEntriesFor({ components, panes: new Registry<ComponentTypeId, PaneExtension>('pane') }, services, light).entries;
      expect(rows.find((entry) => 'path' in entry && entry.path.join('.') === 'intensity')).toMatchObject({ tunable: true });
      expect(rows.filter((entry) => 'path' in entry && entry.tunable === true)).toHaveLength(1);
      services.play.tuneComponentField(lamp.entity.id, light, ['intensity'], 3);

      expect(put).toHaveBeenCalledWith(lamp.entity.id, { ...light, intensity: 3 });
    });

    it('tunes several selected relays together', async () => {
      const [left, right] = [mast('Left'), mast('Right')];
      right.entity.transform.position = [3, 0, 0];
      services.documents.load(sceneWith([left, right]));
      const world = await playing();

      const relays = new MultiTarget(registries, services, [left.entity.id, right.entity.id])
        .components()
        .find(({ type }) => type === 'sample.relay');
      relays?.tune(['tuning', 'gain'], 3);
      world.reconcile();

      expect(gainOf(world, left)).toBe(3);
      expect(gainOf(world, right)).toBe(3);
      expect(relays?.read(['tuning', 'gain'])).toBe(3);
    });

    it('is kept by a game that restarts the window’s scene, and handed to no other scene', async () => {
      /** Goes to a scene once asked: its own, or Boss. */
      class Director extends Behaviour {
        static to: string | null = null;
        override onUpdate() {
          const to = Director.to;
          if (to === null) return;
          Director.to = null;
          void this.scenes?.go(to === 'self' ? (this.scenes.current ?? '') : to);
        }
      }
      const DIRECTOR = fixedId('asset', 'script-director');
      seed(scriptsService.of(services).store, { bundle: new ScriptBundle(new Map([[DIRECTOR, Director]])) });
      const director: ScriptComponent = { ...scriptType.create(), assetId: DIRECTOR };
      const tower = mast();
      services.documents.load(sceneWith([tower, createEntity('Director', [director])]));
      const first = await playing();
      tune(tower, 5);

      Director.to = 'self';
      first.frame(1 / 60);
      const entry = first.activeScene;
      await until(() => first.activeScene !== null && first.activeScene !== entry, 'the restarted scene');
      // One world for the whole game: the scene restarts in it.
      expect(live().playWorld).toBe(first);
      expect(gainOf(first, tower)).toBe(5);

      const put = vi.spyOn(World.prototype, 'putComponent');
      Director.to = 'Boss';
      first.frame(1 / 60);
      const again = first.activeScene;
      await until(() => first.activeScene !== null && first.activeScene !== again, 'Boss');
      tune(tower, 7);
      expect(put).not.toHaveBeenCalled();
    });

    it('is gone at the next Play, which starts from the document', async () => {
      const tower = mast();
      services.documents.load(sceneWith([tower]));
      await playing();
      tune(tower, 5);
      stop();

      const next = await playing();

      expect(gainOf(next, tower)).toBe(1);
      expect(facts().tuned).toEqual([]);
    });

    it('is offered at Stop, and in the Edit menu until the next Play', async () => {
      const tower = mast();
      services.documents.load(sceneWith([tower]));
      await playing();
      tune(tower, 5);

      stop();

      expect(toasts()).toHaveLength(1);
      expect(toast()).toMatchObject({ kind: 'info', title: 'Keep the values tuned during Play?' });
      expect(keepTuning.can(currentContext(registries, services))).toBe(true);
      expect(keepTuning.label(currentContext(registries, services))).toBe('Keep Tuned Values');

      play();
      expect(toasts()).toEqual([]);
      await until(() => session?.playWorld != null, 'the next world');
      stop();
      expect(keepTuning.can(currentContext(registries, services))).toBe(false);
      expect(toasts()).toEqual([]);
    });

    it('is dropped when the window shows another scene', async () => {
      const tower = mast();
      services.documents.load(sceneWith([tower]));
      await playing();
      tune(tower, 5);
      stop();

      seed(services.project.store, { sceneId: BOSS.id });

      expect(keepTuning.can(currentContext(registries, services))).toBe(false);
      expect(toasts()).toEqual([]);
    });

    it('offers nothing when nothing was tuned', async () => {
      services.documents.load(sceneWith([mast()]));
      await playing();

      stop();

      expect(toasts()).toEqual([]);
      expect(keepTuning.can(currentContext(registries, services))).toBe(false);
    });

    it('keeps an instance’s tuned field as its override', async () => {
      const inside = mast();
      const BUOY = fixedId('asset', 'buoy');
      seedDocuments(services.assets, prefabKind, new Map([[BUOY, { ...prefabWith('Buoy', [inside], inside.entity.id), id: BUOY }]]));
      const instance = createEntity('Buoy', [createPrefabInstance(BUOY)]);
      services.documents.load(sceneWith([instance]));
      const buoy = componentOf(inside, 'sample.relay');
      await playing();

      services.play.tuneComponentField(instancedId(instance.entity.id, inside.entity.id), buoy, ['reach'], samples.reachOf('beam'));
      stop();
      firstAction().onClick();

      expect(
        findComponent(services.documents.content(), instance.entity.id, 'prefabInstance')?.overrides[inside.entity.id]?.components?.[buoy.id],
      ).toBeDefined();
      expect(selectUndoLabel(services.documents.store.getState())).toBe('Keep tuned values');
    });
  });
});
