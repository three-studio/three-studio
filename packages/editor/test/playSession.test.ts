import {
  ASSET_MANIFEST_VERSION,
  PROJECT_FORMAT_VERSION,
  assertDefined,
  createBuildProfiles,
  colliderType,
  createEmptyScene,
  createEntity,
  createMeshEntity,
  createPhysicsMaterial,
  createPhysicsSettings,
  createPrefabInstance,
  createColliderShape,
  createLight,
  createMaterial,
  findComponent,
  instancedId,
  lightType,
  Registry,
  type ComponentDefinition,
  type ComponentDoc,
  type ComponentTypeId,
  type EntityTemplate,
  type SchemaField,
  createRenderingSettings,
  rigidbodyType,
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
} from '@three-studio/core';
import {
  AssetCache,
  Behaviour,
  NO_SCRIPTS,
  NULL_ASSET_RESOLVER,
  Game,
  World,
  inputOf,
  physicsOf,
} from '@three-studio/runtime';
import type { WebGPURenderer } from 'three/webgpu';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { prefabWith, sceneWith } from '../../core/test/fixtures';
import { serveModels, stubImages } from '../../runtime/test/assetFixtures';
import { addEntityInView, placeDroppedAsset } from '../src/commands/placeEntity';
import { commandById, currentContext } from '../src/commands/registry';
import { addEntity, reparentSelection } from '../src/commands/sceneCommands';
import { useAssetStore } from '../src/state/assetStore';
import { selectDirty, useDocumentStore } from '../src/state/documentStore';
import { linkedAsset } from '../src/inspector/buildInspector';
import type { PaneExtension } from '../src/inspector/fields';
import { paneEntriesFor } from '../src/inspector/panes';
import { MultiTarget } from '../src/inspector/target';
import type { EditorServices } from '../src/services/services';
import { useEditorStore } from '../src/state/editorStore';
import { expandedScene } from '../src/state/expansion';
import { Selection } from '../src/state/selection';
import { usePrefabModeStore } from '../src/state/prefabModeStore';
import { useProjectStore } from '../src/state/projectStore';
import { useScriptStore } from '../src/state/scriptStore';
import { useToastStore } from '../src/state/toastStore';
import { useViewportStore } from '../src/state/viewportStore';
import { PlaySession, playSceneId, type PlayHost } from '../src/viewport/PlaySession';
import type { Presentation } from '../src/viewport/Presentation';
import { builtInRegistries } from './registries';
import { StudioTime } from '@three-studio/runtime/time/StudioTime';
import { testHost, testServices, type TestHost } from './services';

const registries = builtInRegistries();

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
  settings: {
    loadingScene: null,
    rendering: createRenderingSettings(),
    physics: createPhysicsSettings(),
    build: createBuildProfiles('Session'),
  },
};

const realSavePrefab = useAssetStore.getState().savePrefab;
const realBuild = useScriptStore.getState().build;
const realSavePhysicsMaterial = useAssetStore.getState().savePhysicsMaterial;

const toasts = () => useToastStore.getState().toasts;
const toast = (at = 0) => assertDefined(toasts()[at], `toast ${at}`);
/** What a toast offers first: Show Console, Stop, Keep. */
const firstAction = (at = 0) => assertDefined(toast(at).actions?.[0], `toast ${at}'s action`);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * A start goes through a few awaits. The longest is the physics module, which
 * Rapier's `-compat` build loads under Node in well under a second.
 */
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
    rendering: createRenderingSettings(),
    registries: builtInRegistries(),
    assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
    onPlayPressed: () => calls.push('pressed'),
    onPlayStopped: () => calls.push('stopped'),
  };
}


/** Every compile fails, with these errors where `scriptStore.build` leaves them. */
function compilesFail(errors: string[]): void {
  useScriptStore.setState({
    build: async () => {
      useScriptStore.setState({ errors });
      return false;
    },
  });
}

/** Every compile waits: `finish(n, …)` ends the n-th one asked for. */
function compilesHeld(): { finish: (index: number, compiled: boolean, errors?: string[]) => Promise<void> } {
  const pending: ((compiled: boolean) => void)[] = [];
  useScriptStore.setState({ build: () => new Promise<boolean>((resolve) => pending.push(resolve)) });
  return {
    finish: async (index, compiled, errors = []) => {
      useScriptStore.setState({ errors });
      assertDefined(pending[index], `compile ${index}`)(compiled);
      await settle();
    },
  };
}

// The window answers the one scene a script reads from its file.
const BOSS = { id: fixedId('scene', 'boss-scene'), name: 'Boss', path: 'scenes/boss.scene.json', shadowedBy: null };

/** A body nothing can touch: its own problem, which the first scene does not have. */
function bossScene() {
  const scene = sceneWith([createEntity('Crate', [rigidbodyType.create()])]);
  scene.name = 'Boss';
  return scene;
}

describe('a play session', () => {
  /** The window's services, made anew for each test, Play's among them. */
  let services: EditorServices;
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

  beforeEach(() => {
    windowHost = testHost({ 'project:readScene': serializeScene(registries, bossScene()) });
    services = testServices({ registries, host: windowHost.bridge });
    usePrefabModeStore.setState({ stack: [] });
    useDocumentStore.getState().replaceScene(createEmptyScene());
    useProjectStore.setState({
      project,
      sceneId: SCENE_ID,
      scenes: [{ id: SCENE_ID, name: 'Level One', path: 'scenes/level-one.scene.json', shadowedBy: null }],
    });
    const root = createMeshEntity('box');
    useAssetStore.setState({
      physicsMaterials: new Map(),
      prefabs: new Map([[PREFAB_ID, { ...prefabWith('Crate', [root], root.entity.id), id: PREFAB_ID }]]),
      savePrefab: async () => {},
    });
    useViewportStore.setState({ rendererError: null });
    useToastStore.getState().clear();
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    stop();
    session?.dispose();
    session = null;
    useAssetStore.setState({ savePrefab: realSavePrefab, savePhysicsMaterial: realSavePhysicsMaterial });
    useScriptStore.setState({ build: realBuild, errors: [] });
    vi.restoreAllMocks();
  });

  describe('a Play that fails', () => {
    it('says a compile failure in a toast, and gives the view back', async () => {
      compilesFail(['Player.ts(3,1): error TS1005', 'Enemy.ts(9,4): error TS2304']);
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
      expect(useViewportStore.getState().rendererError).toBeNull();
      expect(facts().warnings).toEqual([]);
      expect(host.calls).toEqual(['pressed', 'stopped']);
    });

    it('counts one error as one', async () => {
      compilesFail(['Player.ts(3,1): error TS1005']);
      watching();

      play();
      await until(() => playState() === 'stopped', 'the stop');

      expect(toast().description).toBe('1 error, listed in the Console.');
    });

    it('says a start that throws, and leaves the stack to the Console', async () => {
      // Leaving Prefab Mode saves, and it is the first thing a start does: a save
      // that fails is a start that throws before anything else has run.
      const cause = new Error('the prefab could not be saved');
      useAssetStore.setState({ savePrefab: () => Promise.reject(cause) });
      await usePrefabModeStore.getState().open(PREFAB_ID);
      compilesFail([]);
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
      expect(useViewportStore.getState().rendererError).toBeNull();
      expect(facts().warnings).toEqual([]);
      expect(host.calls).toEqual(['pressed', 'stopped']);
    });

    it('keeps one failure toast, and the next press takes it away at once', async () => {
      compilesFail(['Player.ts(3,1): error TS1005']);
      watching();
      play();
      await until(() => playState() === 'stopped', 'the first stop');
      play();
      await until(() => playState() === 'stopped', 'the second stop');

      expect(toasts()).toHaveLength(1);

      compilesHeld();
      play();

      // Before anything is awaited: the toast is about a Play this press replaces.
      expect(toasts()).toEqual([]);
    });

    it('says nothing for a start nobody waits for any more', async () => {
      const compiles = compilesHeld();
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
      const compiles = compilesHeld();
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
      compilesFail(['Player.ts(3,1): error TS1005']);
      watching();
      play();
      await until(() => playState() === 'stopped', 'the stop');
      const before = useEditorStore.getState().consoleRequests;

      firstAction().onClick();

      expect(useEditorStore.getState().consoleRequests).toBe(before + 1);
    });
  });

  describe('what the session tells the viewport', () => {
    it('tells it of the press before anything is awaited, once a press, and of the stop', async () => {
      // From the press the view's pointer is the game's: the fly controls and the
      // handles go then, not once the world has arrived — the edit image is
      // still on screen for the whole start, to be pressed on.
      const compiles = compilesHeld();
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
   * in for. Physics is on, as in Play: Rapier's `-compat` build loads under Node.
   *
   * `performance` too: Rapier times each step with the window's clock once there
   * is a window, and a window without one makes `world.step()` panic with nothing
   * but `unreachable` to say why.
   */
  function standInForTheBrowser(): void {
    Object.assign(globalThis, {
      window: Object.assign(new EventTarget(), { performance }),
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
      useProjectStore.setState({
        scenes: [{ id: SCENE_ID, name: 'Level One', path: 'scenes/level-one.scene.json', shadowedBy: null }, BOSS],
      });
      // Compiled, with nothing to import: a test puts its classes in the store.
      useScriptStore.setState({ build: async () => true });
    });

    afterEach(() => {
      useScriptStore.setState({ scripts: NO_SCRIPTS });
      GoToBoss.target = 'Boss';
    });

    return () => windowHost.invoked.flatMap(([name, args]) => (name === 'project:readScene' ? [args[0]] : []));
  }

  /** The document becomes one entity whose script moves to Boss from its first frame. */
  function directedToBoss(): void {
    useScriptStore.setState({ scripts: new Map([[GO_TO_BOSS, GoToBoss]]) });
    const director: ScriptComponent = { ...scriptType.create(), assetId: GO_TO_BOSS };
    useDocumentStore.getState().replaceScene(sceneWith([createEntity('Director', [director])]));
  }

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
      expect(boss.warnings.some((warning) => warning.includes('"Crate" has a Rigid Body but no Collider'))).toBe(true);
      // What Boss found while it was built, which its `onWarning` never hears —
      // and none of the first scene's.
      expect(facts().warnings).toEqual(boss.warnings);
    });

    it('plays a collider with the physics material it links, and does not call it missing', async () => {
      const ICE = fixedId('asset', 'ice');
      const cube = createMeshEntity('box');
      cube.entity.name = 'Cube';
      cube.components.push({ ...colliderType.create(), materialId: ICE });
      useDocumentStore.getState().replaceScene(sceneWith([cube]));
      useAssetStore.setState({ physicsMaterials: new Map([[ICE, { ...createPhysicsMaterial(), friction: 0 }]]) });
      watching();

      play();
      await until(() => live().playWorld !== null, 'the world');

      expect(running().warnings.filter((line) => line.includes('"Cube"'))).toEqual([]);
    });

    it('takes a running game down once when the session goes', async () => {
      // The host owns the world: taking both down freed its physics world twice,
      // and Rapier throws on the second.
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
      const compiles = compilesHeld();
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
      compilesFail(['Player.ts(3,1): error TS1005']);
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
      const compiles = compilesHeld();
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
      compilesFail(['Player.ts(3,1): error TS1005']);
      watching();

      play();
      live().gameDrawn();
      await until(() => playState() === 'stopped', 'the stop');

      expect(gameShown()).toBe(false);
    });
  });

  const doc = () => useDocumentStore.getState();

  describe('what a launch sends while the editor plays', () => {
    const launchSnapshot = () => services.play.launchSnapshot();
    const readPlayInputs = () => services.play.readInputs();

    it('is what Play started from, until Stop', async () => {
      // The compile held open, so Play stays at the point where it has taken its
      // inputs and nothing has run yet: no renderer is needed to get there.
      let finishBuild: (compiled: boolean) => void = () => {};
      useScriptStore.setState({
        build: () => new Promise<boolean>((resolve) => (finishBuild = resolve)),
      });
      watching();

      play();
      await Promise.resolve();
      const atPress = launchSnapshot();
      // The document itself, with no copy taken at the press: the scene lock
      // holds it still until Stop.
      const scene = doc().scene;
      expect(atPress.entry.scene).toBe(scene);

      // The scene is locked during Play: an entity added now is refused, and the
      // document stays the one Play started from.
      const refused = vi.spyOn(console, 'error').mockImplementation(() => {});
      addEntity(createMeshEntity('box'));
      refused.mockRestore();
      expect(doc().scene).toBe(scene);

      // What Play still lets change is the asset tables. A material written now
      // is in what Play would run, and not in what a launch sends, which keeps
      // the table from the press.
      const LATER = fixedId('asset', 'material-written-during-play');
      useAssetStore.setState((state) => ({
        materials: new Map(state.materials).set(LATER, createMaterial('#ff0000')),
      }));
      expect(readPlayInputs().materials.get(LATER)).toBeDefined();
      expect(launchSnapshot().materials.get(LATER)).toBeUndefined();
      expect(launchSnapshot().materials).toBe(atPress.materials);
      expect(launchSnapshot().entry.scene).toBe(atPress.entry.scene);

      stop();
      expect(launchSnapshot().materials.get(LATER)).toBeDefined();
      expect(launchSnapshot().entry.scene).toBe(doc().scene);

      finishBuild(false);
      await Promise.resolve();
    });

    it('is the document again when Stop comes while Prefab Mode is being left', async () => {
      // Play leaves Prefab Mode before it reads anything, and leaving saves. A
      // Stop pressed during that save is handled before Play has taken its
      // inputs, so nothing after it would clear what Play then takes.
      let finishSave: () => void = () => {};
      useAssetStore.setState({
        savePrefab: () => new Promise<void>((resolve) => (finishSave = resolve)),
      });
      useScriptStore.setState({ build: () => new Promise<boolean>(() => {}) });
      await usePrefabModeStore.getState().open(PREFAB_ID);
      watching();

      play();
      stop();
      finishSave();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(usePrefabModeStore.getState().stack).toHaveLength(0);
      addEntity(createMeshEntity('box'));
      expect(launchSnapshot().entry.scene).toBe(doc().scene);
    });
  });

  describe('Stop, by the document’s identity', () => {
    /*
     * Stop used to put back a copy of the document taken at the press, every
     * time: every entity a new object, and the edit view, the Hierarchy and the
     * Inspector all told the whole document had changed. With the scene locked
     * from the press the document Stop finds is the one Play started from, so
     * Stop asks whether it is — and puts it back only if something wrote the
     * scene round the lock.
     */
    it('leaves the document it finds alone, and nothing re-reads it', async () => {
      const compiles = compilesHeld();
      watching();
      const scene = doc().scene;
      const since = doc().changesSince(0).revision;
      const structure = doc().structureRevision;

      play();
      stop();
      await compiles.finish(0, false);

      expect(doc().scene).toBe(scene);
      const changes = doc().changesSince(since);
      expect(changes.entities).not.toBe('*');
      expect(changes.entities).toEqual(new Set());
      expect(changes.environment).toBe(false);
      expect(doc().structureRevision).toBe(structure);
      expect(consoleError).not.toHaveBeenCalled();
    });

    it('puts back the document Play started from when something wrote round the lock, and says so', async () => {
      const compiles = compilesHeld();
      watching();
      const scene = doc().scene;
      const past = doc().past;

      play();
      // Nothing in the editor can do this; a write that did would be found here.
      useDocumentStore.setState({ scene: sceneWith([createMeshEntity('box')]) });
      stop();
      await compiles.finish(0, false);

      expect(doc().scene).toBe(scene);
      expect(doc().past).toBe(past);
      expect(consoleError).toHaveBeenCalledTimes(1);
      expect(String(consoleError.mock.calls[0]?.[0])).toMatch(/^\[play\] The scene changed while the game ran, round the lock/);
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
      useScriptStore.setState({ build: async () => true, scripts: new Map([[MOVER, Mover]]) });
      Object.assign(record, { started: false, name: '', frames: 0, offset: [] });
    });

    afterEach(() => {
      useScriptStore.setState({ scripts: NO_SCRIPTS });
    });

    /** The scene as a file opens it — read, so never produced by immer and not frozen — and a copy of it. */
    function opened(): SceneDoc {
      const script: ScriptComponent = { ...scriptType.create(), assetId: MOVER, props: { offset: [1, 2, 3] } };
      const scene = sceneWith([createEntity('Mover', [script])]);
      doc().replaceScene(unwrap(decodeScene(registries, serializeScene(registries, scene)), 'Scene file'));
      return structuredClone(doc().scene);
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
      const scene = doc().scene;
      expect(Object.isFrozen(scene.entities)).toBe(false);

      await playThreeFrames();

      expect(record).toMatchObject({ started: true, name: 'Mover' });
      expect(record.frames).toBeGreaterThan(0);
      expect(record.offset[0]).toBe(1 + record.frames);
      expect(doc().scene).toBe(scene);
      expect(doc().scene).toEqual(authored);

      stop();
      expect(doc().scene).toBe(scene);
      expect(doc().scene).toEqual(authored);
    });

    it('is a copy a script can write, even of a document immer has frozen', async () => {
      opened();
      const id = assertDefined([...doc().scene.entities.keys()][0], 'the mover');
      doc().mutate(
        'Move',
        (draft) => void (assertDefined(draft.entities.get(id), 'the mover').transform.position[0] = 5),
      );
      expect(Object.isFrozen(doc().scene.entities.get(id))).toBe(true);

      await playThreeFrames();

      expect(record).toMatchObject({ started: true, name: 'Mover' });
      expect(facts().warnings.some((warning) => warning.includes('failed in'))).toBe(false);
      expect(doc().scene.entities.get(id)?.name).toBe('Mover');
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
    const realManifest = useAssetStore.getState().manifest;

    afterEach(() => {
      useAssetStore.setState({ manifest: realManifest });
    });

    it('leaves the history, the revision and the unsaved state exactly as they were before Play', async () => {
      const compiles = compilesHeld();
      const a = createMeshEntity('box');
      const b = createMeshEntity('sphere');
      doc().replaceScene(sceneWith([a, b]));
      doc().mutate(
        'Move',
        (draft) => void (assertDefined(draft.entities.get(a.entity.id), 'the box').transform.position[0] = 3),
      );
      useEditorStore.getState().setSelection([a.entity.id]);
      useAssetStore.setState({
        manifest: {
          version: ASSET_MANIFEST_VERSION,
          folders: [],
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
      const { scene, past, future, revision, savedRevision } = doc();
      const dirty = selectDirty(doc());
      watching();

      play();
      commandById('delete').run(currentContext(registries, services));
      commandById('duplicate').run(currentContext(registries, services));
      commandById('undo').run(currentContext(registries, services));
      doc().mutate('Probe', (draft) => void (assertDefined(draft.entities.get(a.entity.id), 'the box').name = 'Probed'));
      addEntityInView(registries, services.viewport, createMeshEntity('box'));
      placeDroppedAsset(registries, PREFAB_ID, [0, 0, 0]);
      reparentSelection(Selection.of([b.entity.id], expandedScene(registries).scene), a.entity.id);
      expect(toasts().map((toast) => toast.title)).toEqual(['Stop the game to edit the scene']);

      stop();
      await compiles.finish(0, false);

      expect(doc().scene).toBe(scene);
      expect(doc().past).toBe(past);
      expect(doc().future).toBe(future);
      expect(doc().revision).toBe(revision);
      expect(doc().savedRevision).toBe(savedRevision);
      expect(selectDirty(doc())).toBe(dirty);
      expect(toasts()).toEqual([]);

      doc().undo();
      expect(doc().scene.entities.get(a.entity.id)?.transform.position[0]).toBe(0);
      doc().redo();
      expect(doc().scene.entities.get(a.entity.id)?.transform.position[0]).toBe(3);
    });
  });

  describe('Save during Play', () => {
    const written: string[] = [];

    beforeEach(() => {
      written.length = 0;
      vi.stubGlobal('window', {
        studio: {
          project: {
            saveScene: async ({ contents }: { contents: string }) => {
              written.push(contents);
            },
          },
        },
      });
      useProjectStore.setState({
        summary: { name: 'Session', path: '/projects/Session', lastOpenedAt: 1 },
        scenePath: 'scenes/level-one.scene.json',
      });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      useProjectStore.setState({ summary: null, scenePath: null });
    });

    it('writes the document Play started from, which reads as saved after Stop', async () => {
      const compiles = compilesHeld();
      doc().mutate('Add', (draft) => void (draft.name = 'Edited before Play'));
      expect(selectDirty(doc())).toBe(true);
      const scene = doc().scene;
      watching();

      play();
      commandById('save').run(currentContext(registries, services));
      await until(() => written.length === 1 && !useProjectStore.getState().saving, 'the save');

      expect(written).toEqual([serializeScene(registries, scene)]);

      stop();
      await compiles.finish(0, false);

      expect(selectDirty(doc())).toBe(false);
      expect(doc().scene).toBe(scene);
    });
  });

  describe('the window’s loaded files', () => {
    beforeAll(() => {
      standInForTheBrowser();
    });

    afterAll(takeTheBrowserBack);

    beforeEach(() => {
      // Compiled, with nothing to import.
      useScriptStore.setState({ build: async () => true });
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
      useDocumentStore.getState().replaceScene(sceneWith([createEntity('Chair', [{ ...modelType.create(), assetId: CHAIR }])]));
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
   * The Inspector tunes the running game during Play: a physics row's value goes
   * into the running world's document, its own copy, and to the play service,
   * never to the window's document, which the scene lock holds still until Stop.
   * The running world takes it at its next pass, at the end of a frame; no
   * viewport runs frames here, so a test reconciles where a frame would.
   */
  describe('tuning the running game', () => {
    withBoss();

    const ICE = fixedId('asset', 'ice');

    /** A Cube with a Rigid Body of mass 1 and a Collider, as Add Component makes them. */
    function cube(name = 'Cube'): EntityTemplate {
      const template = createMeshEntity('box');
      template.entity.name = name;
      template.components.push(rigidbodyType.create(), colliderType.create());
      return template;
    }

    function componentOf<T extends ComponentDoc['type']>(template: EntityTemplate, type: T) {
      const found = template.components.find((component): component is Extract<ComponentDoc, { type: T }> => component.type === type);
      if (!found) throw new Error(`"${template.entity.name}" has no ${type}.`);
      return found;
    }

    /** The running mass of the template's body. */
    const massOf = (world: World | null, template: EntityTemplate) =>
      (world === null ? null : physicsOf(world))?.body(template.entity.id)?.mass;

    /** A session watching the transport, and the world Play starts. */
    async function playing(): Promise<World> {
      if (!session) watching();
      play();
      await until(() => session?.playWorld != null, 'the world');
      return running();
    }

    const tune = (template: EntityTemplate, value: number) =>
      services.play.tuneComponentField(template.entity.id, componentOf(template, 'rigidbody').id, ['mass'], value);

    it('changes the running body, and nothing in the document', async () => {
      const box = cube();
      doc().replaceScene(sceneWith([box]));
      const world = await playing();
      const revision = doc().revision;

      tune(box, 5);
      world.reconcile();

      expect(massOf(world, box)).toBeCloseTo(5, 5);
      expect(doc().revision).toBe(revision);
      stop();
      expect(consoleError.mock.calls.flat().some((line) => String(line).includes('round the lock'))).toBe(false);
    });

    it('waits for no frame while paused: the running world takes it at the pass the paused viewport runs', async () => {
      const box = cube();
      doc().replaceScene(sceneWith([box]));
      const world = await playing();
      services.play.togglePause();

      tune(box, 5);
      expect(massOf(world, box)).toBeCloseTo(1, 5);
      world.reconcile();

      expect(massOf(world, box)).toBeCloseTo(5, 5);
    });

    it('plays a linked physics material with the values tuned on it', async () => {
      const ice = { ...createPhysicsMaterial(), friction: 0.05 };
      const save = vi.fn(async () => {});
      useAssetStore.setState({ physicsMaterials: new Map([[ICE, ice]]), savePhysicsMaterial: save });
      const box = cube();
      const collider = componentOf(box, 'collider');
      collider.materialId = ICE;
      doc().replaceScene(sceneWith([box]));
      const world = await playing();
      const handed = vi.spyOn(world, 'setAssetValues');

      const linked = assertDefined(linkedAsset(registries, services.play, collider, ['material', 'friction']), 'the link');
      services.play.tuneLinkedAsset(linked.kind, linked.assetId, linked.path, 0);

      expect(handed).toHaveBeenCalledWith(ICE, { ...ice, friction: 0 });
      expect(save).not.toHaveBeenCalled();
    });

    it('puts a component whose field any type marks tunable into the running game', async () => {
      // A Light whose intensity tunes: no physics, and nothing in the editor names it.
      const intensity: SchemaField = { ...assertDefined(lightType.schema['intensity'], 'the light’s intensity'), tunable: true };
      const tunedLight = { ...lightType, schema: { ...lightType.schema, intensity } };
      const components = new Registry<ComponentTypeId, ComponentDefinition>('component type');
      components.register(tunedLight satisfies ComponentDefinition);
      const lamp = createEntity('Lamp', [createLight('point')]);
      const light = componentOf(lamp, 'light');
      doc().replaceScene(sceneWith([lamp]));
      const world = await playing();
      const put = vi.spyOn(world, 'putComponent');

      const rows = paneEntriesFor({ components, panes: new Registry<ComponentTypeId, PaneExtension>('pane') }, services, light).entries;
      expect(rows.find((entry) => 'path' in entry && entry.path.join('.') === 'intensity')).toMatchObject({ tunable: true });
      expect(rows.filter((entry) => 'path' in entry && entry.tunable === true)).toHaveLength(1);
      services.play.tuneComponentField(lamp.entity.id, light.id, ['intensity'], 3);

      expect(put).toHaveBeenCalledWith(lamp.entity.id, { ...light, intensity: 3 });
    });

    it('tunes several selected bodies together', async () => {
      const [left, right] = [cube('Left'), cube('Right')];
      right.entity.transform.position = [3, 0, 0];
      doc().replaceScene(sceneWith([left, right]));
      const world = await playing();

      const body = new MultiTarget(registries, services.play, [left.entity.id, right.entity.id])
        .components()
        .find(({ type }) => type === 'rigidbody');
      body?.tune(['mass'], 3);
      world.reconcile();

      expect(massOf(world, left)).toBeCloseTo(3, 5);
      expect(massOf(world, right)).toBeCloseTo(3, 5);
      expect(body?.read(['mass'])).toBe(3);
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
      useScriptStore.setState({ scripts: new Map([[DIRECTOR, Director]]) });
      const director: ScriptComponent = { ...scriptType.create(), assetId: DIRECTOR };
      const box = cube();
      doc().replaceScene(sceneWith([box, createEntity('Director', [director])]));
      const first = await playing();
      tune(box, 5);

      Director.to = 'self';
      first.frame(1 / 60);
      const entry = first.activeScene;
      await until(() => first.activeScene !== null && first.activeScene !== entry, 'the restarted scene');
      // One world for the whole game: the scene restarts in it.
      expect(live().playWorld).toBe(first);
      expect(massOf(first, box)).toBeCloseTo(5, 5);

      const put = vi.spyOn(World.prototype, 'putComponent');
      Director.to = 'Boss';
      first.frame(1 / 60);
      const again = first.activeScene;
      await until(() => first.activeScene !== null && first.activeScene !== again, 'Boss');
      tune(box, 7);
      expect(put).not.toHaveBeenCalled();
    });

    it('is gone at the next Play, which starts from the document', async () => {
      const box = cube();
      doc().replaceScene(sceneWith([box]));
      await playing();
      tune(box, 5);
      stop();

      const next = await playing();

      expect(massOf(next, box)).toBeCloseTo(1, 5);
      expect(facts().tuned).toEqual([]);
    });

    it('is offered at Stop, and in the Edit menu until the next Play', async () => {
      const box = cube();
      doc().replaceScene(sceneWith([box]));
      await playing();
      tune(box, 5);

      stop();

      expect(toasts()).toHaveLength(1);
      expect(toast()).toMatchObject({ kind: 'info', title: 'Keep the values tuned during Play?' });
      expect(commandById('keepTuning').can(currentContext(registries, services))).toBe(true);
      expect(commandById('keepTuning').label(currentContext(registries, services))).toBe('Keep Tuned Values');

      play();
      expect(toasts()).toEqual([]);
      await until(() => session?.playWorld != null, 'the next world');
      stop();
      expect(commandById('keepTuning').can(currentContext(registries, services))).toBe(false);
      expect(toasts()).toEqual([]);
    });

    it('is dropped when the window shows another scene', async () => {
      const box = cube();
      doc().replaceScene(sceneWith([box]));
      await playing();
      tune(box, 5);
      stop();

      useProjectStore.setState({ sceneId: BOSS.id });

      expect(commandById('keepTuning').can(currentContext(registries, services))).toBe(false);
      expect(toasts()).toEqual([]);
    });

    it('offers nothing when nothing was tuned', async () => {
      doc().replaceScene(sceneWith([cube()]));
      await playing();

      stop();

      expect(toasts()).toEqual([]);
      expect(commandById('keepTuning').can(currentContext(registries, services))).toBe(false);
    });

    it('keeps an instance’s tuned field as its override', async () => {
      const inside = createMeshEntity('sphere');
      inside.components.push({ ...colliderType.create(), shape: createColliderShape('sphere') });
      const BALL = fixedId('asset', 'ball');
      useAssetStore.setState({ prefabs: new Map([[BALL, { ...prefabWith('Ball', [inside], inside.entity.id), id: BALL }]]) });
      const instance = createEntity('Ball', [createPrefabInstance(BALL)]);
      doc().replaceScene(sceneWith([instance]));
      const ball = componentOf(inside, 'collider');
      await playing();

      services.play.tuneComponentField(instancedId(instance.entity.id, inside.entity.id), ball.id, ['shape'], createColliderShape('capsule'));
      stop();
      firstAction().onClick();

      expect(
        findComponent(doc().scene, instance.entity.id, 'prefabInstance')?.overrides[inside.entity.id]?.components?.[ball.id],
      ).toBeDefined();
      expect(doc().undoLabel()).toBe('Keep tuned values');
    });
  });
});
