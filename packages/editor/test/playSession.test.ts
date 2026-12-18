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
  inputOf,
  type World,
} from '@three-studio/runtime';
import type { WebGPURenderer } from 'three/webgpu';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prefabWith, sceneWith } from '../../core/test/fixtures';
import { serveModels, stubImages } from '../../runtime/test/assetFixtures';
import { addEntityInView, placeDroppedAsset } from '../src/commands/placeEntity';
import { commandById, currentContext } from '../src/commands/registry';
import { reparentSelection } from '../src/commands/sceneCommands';
import { useAssetStore } from '../src/state/assetStore';
import { selectDirty, useDocumentStore } from '../src/state/documentStore';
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
import { testServices } from './services';

const registries = builtInRegistries();
const services = testServices({ registries });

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

const toasts = () => useToastStore.getState().toasts;
const playState = () => useEditorStore.getState().playState;
const play = () => useEditorStore.getState().play();
const stop = () => useEditorStore.getState().stop();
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

let session: PlaySession | null = null;

/** A session watching the transport, as the viewport builds one. */
function watching(): StubHost {
  const host = stubHost();
  session = new PlaySession(host);
  session.watch();
  return host;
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
      pending[index]!(compiled);
      await settle();
    },
  };
}

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  usePrefabModeStore.setState({ stack: [] });
  stop();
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
  useViewportStore.setState({ rendererError: null, playWarnings: [] });
  useToastStore.getState().clear();
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  session?.dispose();
  session = null;
  useAssetStore.setState({ savePrefab: realSavePrefab });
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
    expect(toasts()[0]!.actions).toEqual([
      { label: 'Show Console', primary: true, onClick: expect.any(Function) },
    ]);
    // Neither of the two places that used to say it: the whole view, or the
    // problems box over a game that never came.
    expect(useViewportStore.getState().rendererError).toBeNull();
    expect(useViewportStore.getState().playWarnings).toEqual([]);
    expect(host.calls).toEqual(['pressed', 'stopped']);
  });

  it('counts one error as one', async () => {
    compilesFail(['Player.ts(3,1): error TS1005']);
    watching();

    play();
    await until(() => playState() === 'stopped', 'the stop');

    expect(toasts()[0]!.description).toBe('1 error, listed in the Console.');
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
    expect(toasts()[0]!.actions).toEqual([
      { label: 'Show Console', primary: true, onClick: expect.any(Function) },
    ]);
    expect(consoleError).toHaveBeenCalledWith('[play] The game could not start:', cause);
    expect(useViewportStore.getState().rendererError).toBeNull();
    expect(useViewportStore.getState().playWarnings).toEqual([]);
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
    expect(useViewportStore.getState().playWarnings).toEqual([]);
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

    toasts()[0]!.actions![0]!.onClick();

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
    useEditorStore.getState().togglePause();
    useEditorStore.getState().togglePause();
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
function standInForTheBrowser(studio: object = {}): void {
  Object.assign(globalThis, {
    window: Object.assign(new EventTarget(), { performance, studio }),
    document: new EventTarget(),
  });
}

/** Taken back down: a global left behind is one this file wrote for another file to find. */
function takeTheBrowserBack(): void {
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'document');
}

// The window answers the one scene a script reads from its file.
const BOSS = { id: fixedId('scene', 'boss-scene'), name: 'Boss', path: 'scenes/boss.scene.json', shadowedBy: null };
const GO_TO_BOSS = fixedId('asset', 'script-go-to-boss');

/** A body nothing can touch: its own problem, which the first scene does not have. */
function bossScene() {
  const scene = sceneWith([createEntity('Crate', [rigidbodyType.create()])]);
  scene.name = 'Boss';
  return scene;
}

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
 * describe that calls this: the hooks are its own. What comes back fills with
 * every path the window is asked to read.
 */
function withBoss(): string[] {
  const reads: string[] = [];

  beforeAll(() => {
    const readScene = async (path: string) => {
      reads.push(path);
      return serializeScene(registries, bossScene());
    };
    standInForTheBrowser({ project: { readScene } });
  });

  afterAll(takeTheBrowserBack);

  beforeEach(() => {
    useProjectStore.setState({
      scenes: [{ id: SCENE_ID, name: 'Level One', path: 'scenes/level-one.scene.json', shadowedBy: null }, BOSS],
    });
    // Compiled, with nothing to import: a test puts its classes in the store.
    useScriptStore.setState({ build: async () => true });
    reads.length = 0;
  });

  afterEach(() => {
    useScriptStore.setState({ scripts: NO_SCRIPTS });
    GoToBoss.target = 'Boss';
  });

  return reads;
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

    useEditorStore.getState().togglePause();
    playing.advance(0.02);
    expect(update).toHaveBeenCalledTimes(1);
    expect(reconcile).toHaveBeenCalledTimes(1);

    const elapsed = host.time.elapsed;
    useEditorStore.getState().requestStep();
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
    await until(() => session!.playWorld !== null, 'the world');
    const world = session!.playWorld!;

    expect(world.warnings.length).toBeGreaterThan(0);
    expect(useViewportStore.getState().playWarnings).toEqual(world.warnings);

    stop();

    expect(useViewportStore.getState().playWarnings).toEqual([]);
  });

  it('follow a script to the scene it moves to', async () => {
    directedToBoss();
    watching();
    play();
    await until(() => session!.playWorld !== null, 'the first world');
    const first = session!.playWorld!;

    // The frame loop's own call, which runs the script's first update.
    first.frame(1 / 60);
    const entry = first.activeScene;
    await until(() => first.activeScene !== null && first.activeScene !== entry, 'Boss');
    // One world for the whole game: Boss loads into it.
    expect(session!.playWorld).toBe(first);
    const boss = first;

    expect(reads).toEqual([BOSS.path]);
    expect(boss.warnings.some((warning) => warning.includes('"Crate" has a Rigid Body but no Collider'))).toBe(true);
    // What Boss found while it was built, which its `onWarning` never hears —
    // and none of the first scene's.
    expect(useViewportStore.getState().playWarnings).toEqual(boss.warnings);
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
    await until(() => session!.playWorld !== null, 'the world');

    expect(session!.playWorld!.warnings.filter((line) => line.includes('"Cube"'))).toEqual([]);
  });

  it('takes a running game down once when the session goes', async () => {
    // The host owns the world: taking both down freed its physics world twice,
    // and Rapier throws on the second.
    watching();
    play();
    await until(() => session!.playWorld !== null, 'the world');

    expect(() => session!.dispose()).not.toThrow();
    expect(session!.playWorld).toBeNull();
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
    await until(() => session!.playWorld !== null, 'the first world');
    const first = session!.playWorld!;

    hearsItsCanvasAlone(first, host.gameView.canvas);

    // The frame loop's own call, which runs the script's first update.
    first.frame(1 / 60);
    const entry = first.activeScene;
    await until(() => first.activeScene !== null && first.activeScene !== entry, 'Boss');
    // One world for the whole game: Boss loads into it.
    expect(session!.playWorld).toBe(first);

    hearsItsCanvasAlone(session!.playWorld!, host.gameView.canvas);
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

  const runningScene = () => useViewportStore.getState().runningScene;

  it('is the window’s from the press, then each scene the game moves to, and nothing at Stop', async () => {
    directedToBoss();
    const compiles = compilesHeld();
    watching();
    expect(runningScene()).toBeNull();

    // Before anything is awaited: what starts is named while it starts.
    play();
    expect(runningScene()).toBe(SCENE_ID);

    await compiles.finish(0, true);
    await until(() => session!.playWorld !== null, 'the first world');
    const first = session!.playWorld!;
    expect(runningScene()).toBe(SCENE_ID);

    // The frame loop's own call, which runs the script's first update: Boss, by its name.
    first.frame(1 / 60);
    const entry = first.activeScene;
    await until(() => first.activeScene !== null && first.activeScene !== entry, 'Boss');
    // One world for the whole game: Boss loads into it.
    expect(session!.playWorld).toBe(first);
    expect(runningScene()).toBe(BOSS.id);

    stop();
    expect(runningScene()).toBeNull();
  });

  it('is Boss’s id when a script names Boss by its id', async () => {
    GoToBoss.target = BOSS.id;
    directedToBoss();
    watching();
    play();
    await until(() => session!.playWorld !== null, 'the first world');
    const first = session!.playWorld!;

    first.frame(1 / 60);
    const entry = first.activeScene;
    await until(() => first.activeScene !== null && first.activeScene !== entry, 'Boss');
    // One world for the whole game: Boss loads into it.
    expect(session!.playWorld).toBe(first);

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
    useViewportStore.setState({ gameShown: true });
  });

  const gameShown = () => useViewportStore.getState().gameShown;

  it('is nothing from the press until the frame loop has drawn the game, and nothing at Stop', async () => {
    const compiles = compilesHeld();
    watching();

    play();
    expect(gameShown()).toBe(false);

    // Drawn before there is a world: the loop had nothing to draw.
    session!.gameDrawn();
    expect(gameShown()).toBe(false);

    await compiles.finish(0, true);
    await until(() => session!.playWorld !== null, 'the world');
    expect(gameShown()).toBe(false);

    session!.gameDrawn();
    expect(gameShown()).toBe(true);

    stop();
    expect(gameShown()).toBe(false);
  });

  it('is nothing after a start that failed', async () => {
    compilesFail(['Player.ts(3,1): error TS1005']);
    watching();

    play();
    session!.gameDrawn();
    await until(() => playState() === 'stopped', 'the stop');

    expect(gameShown()).toBe(false);
  });
});

const doc = () => useDocumentStore.getState();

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
    expect(String(consoleError.mock.calls[0]![0])).toMatch(/^\[play\] The scene changed while the game ran, round the lock/);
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
  /** What the script saw itself do. */
  const record = { started: false, name: '', frames: 0, offset: [] as number[] };

  /** Reads its entity's name as it starts, and moves its own offset every frame. */
  class Mover extends Behaviour {
    static override properties = { offset: { type: 'vec3' as const, default: [0, 0, 0] as Vec3 } };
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
    await until(() => session!.playWorld !== null, 'the world');
    const world = session!.playWorld!;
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
    expect(useViewportStore.getState().playWarnings.some((warning) => warning.includes('failed in'))).toBe(false);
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
    const played = new PlaySession({ ...stubHost(), assets });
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
