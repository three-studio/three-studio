import {
  LAUNCH_SNAPSHOT_VERSION,
  decodeScene,
  documentsOf,
  findComponentById,
  formatLogArgs,
  resolveScene,
  unwrap,
  type ComponentId,
  type CoreRegistries,
  type EntityId,
  type LaunchSnapshot,
  type Libraries,
  type SceneEntry,
  type SceneId,
  materialKind,
  physicsMaterialKind,
  prefabKind,
} from '@three-studio/core';
import {
  Game,
  audioOf,
  type AssetCache,
  type GameView,
  type RuntimeRegistries,
  type SceneSource,
  type StudioTime,
  type World,
} from '@three-studio/runtime';
import type { WebGPURenderer } from 'three/webgpu';
import { writeComponentPath } from '../commands/sceneCommands';
import { currentSceneName } from '../commands/sceneFiles';
import { reloadedSince } from '../services/assets';
import { selectPrefabOpen } from '../services/documents';
import type { ProjectService } from '../services/project';
import type { ToastSlot } from '../services/notifications';
import type { FileWrite } from '../state/history';
import type { Presentation } from './Presentation';
import type { ViewportServices } from './viewportServices';

/**
 * What running a game needs from the viewport, and it is deliberately little.
 *
 * The renderer and the game's canvas, because the world draws through the one
 * renderer this document is allowed. And two announcements, because from the
 * press of Play the edit view is no longer the editor's to drive — flying it
 * over a frozen picture, or dragging a handle into an edit the scene lock
 * refuses — and deciding which of the viewport's parts that touches is the
 * viewport's business, not this one's.
 */
export interface PlayHost {
  readonly renderer: WebGPURenderer;
  /** The window's loaded files: Play draws the models the edit view already holds. */
  readonly assets: AssetCache;
  /** The game's own canvas, on the Viewport's stage; the world's `Input` listens on it. */
  readonly gameView: Presentation;
  /** What the game's frames are drawn by, which lays its world's screen layers over that canvas. */
  readonly gameHost: GameView;
  /** The window's registries, which the game is built from as the edit view is. */
  readonly registries: RuntimeRegistries;
  /** The window's clock, which the game reads as the edit view does: Pause and Step move it. */
  readonly time: StudioTime;
  /**
   * Play was pressed. Called before anything is awaited: the start takes as
   * long as the compile and the load, and the view is not the editor's for any
   * of it.
   */
  onPlayPressed(): void;
  onPlayStopped(): void;
}

/**
 * Where a running game finds its scenes: by id or by name, never by path — a
 * build files every scene under its id, so a script naming a path would work
 * here and break once exported.
 *
 * The entry is answered from what Play started with every time it is asked
 * for, not only the first: a script that restarts the level asks for the scene
 * it is in, and the saved file used to answer, so a restart dropped every
 * unsaved edit. A device answers the same way, from the launch it holds.
 * A fresh copy each time, the game's first scene included: the game mutates
 * the world it is handed, the next restart has to begin from the scene as
 * authored, and the entry's scene is the editor's own document.
 *
 * Every other scene is read from its file, as it always was.
 */
export function playSceneSource(
  registries: CoreRegistries,
  project: ProjectService,
  entry: LaunchSnapshot['entry'],
  readFile: (path: string) => Promise<string>,
): SceneSource {
  return {
    read: async (idOrName) => {
      if (namesEntry(entry, idOrName)) return structuredClone(entry.scene);
      const scene = resolveScene(project.store.getState().scenes, idOrName);
      if (!scene) throw new Error(`No scene "${idOrName}" in this project.`);
      return unwrap(decodeScene(registries, await readFile(scene.path)), scene.path);
    },
  };
}

/**
 * The id of the scene a running game asked for, by the rule `playSceneSource`
 * reads it with: the entry by its id or its name, then the project's scenes by
 * id, then by name. `null` when the project has no such scene.
 *
 * A game asks for a scene by whatever it was given — Play adopts its first
 * scene by its name, the loading scene setting holds an id, a script names
 * either — and what the editor keeps of a scene is its id. By the source's own
 * rule, so that the id is the one of the scene the game was handed: the entry's
 * name finds the entry even where another folder holds a file of that name.
 */
export function playSceneId(
  entry: LaunchSnapshot['entry'],
  scenes: readonly SceneEntry[],
  idOrName: string,
): SceneId | null {
  if (namesEntry(entry, idOrName)) return entry.id;
  return resolveScene(scenes, idOrName)?.id ?? null;
}

/** Whether a game asking for `idOrName` asks for the scene Play started from. */
function namesEntry(entry: LaunchSnapshot['entry'], idOrName: string): boolean {
  return idOrName === entry.id || idOrName === entry.name;
}

/**
 * Play, Pause, Stop — and everything that has to happen around them.
 *
 * Lifted out of `EditorViewport`, where `beginPlay` alone was a hundred and
 * twenty lines among six other jobs. What is here is one question asked in one
 * place: what does pressing Play do, and what does Stop have to undo.
 */
export class PlaySession {
  /** Non-null while the game is running; owns its own scene graph and physics. */
  private world: World | null = null;
  /** Owns the world while playing, and moves it between scenes. */
  private game: Game | null = null;
  /** The assets' reload count the running game has followed to: what it loads again past it. */
  private reloadsSeen = 0;
  private unsubscribePlayState: (() => void) | null = null;
  private unsubscribeScene: (() => void) | null = null;
  /**
   * Which start is the one somebody waits for: bumped at every press, every
   * Stop and `dispose`. A start that finds it moved after an await has been
   * replaced — by a Stop, or by a Stop and another Play — and goes no further,
   * saying nothing.
   *
   * A count, because asking whether something is stopped, which is what each
   * await used to ask, cannot tell one Play from the next: with Play, Stop and
   * Play again during one compile, the first start saw a game running, so its
   * compile failure stopped the second Play, and a host it went on to build ran
   * beside the second's.
   */
  private session = 0;
  /** A failed Play, said once and never stacked; the next press takes it away. */
  private readonly failure: ToastSlot;

  /**
   * @param services The window's: Play's own service, which this session
   *   follows and reports to, read per frame from this field.
   */
  constructor(
    private readonly host: PlayHost,
    private readonly services: ViewportServices,
  ) {
    this.failure = services.notifications.slot();
  }

  /** The running game, or `null` when stopped. Read-only; use the transport. */
  get playWorld(): World | null {
    return this.world;
  }

  /**
   * The game's part of the viewport's frame. Playing, a frame of `delta`: the
   * scenes running, and the build of the one a switch moves to behind a
   * loading scene. Paused, one tick when Step asks; otherwise what the game was
   * asked meanwhile, taken without a frame, so a tune shows on the paused game.
   */
  advance(delta: number): void {
    const game = this.game;
    const world = this.world;
    if (game === null || world === null) return;
    const play = this.services.play;
    // An asset applied with new settings during Play: the running game loads
    // it again too, its next pass mounting again what names it. A count
    // compared, each frame, and nothing more while nothing was applied.
    const { reloads } = this.services.assets.store.getState();
    if (reloads.count !== this.reloadsSeen) {
      for (const assetId of reloadedSince(reloads, this.reloadsSeen)) game.reloadAsset(assetId);
      this.reloadsSeen = reloads.count;
    }
    const { playState } = play.store.getState();
    if (playState === 'playing') game.update(delta);
    else if (play.consumeStep()) {
      // One tick of the project's step, as the world reads it. A constant
      // here was 1/60 whatever the project said: at 30 Hz every other Step
      // ran no tick, and at 120 Hz every Step ran two.
      //
      // The clock too, or the surfaces hold still through a step that moves
      // everything else. `step` is the one thing a zero timescale cannot veto.
      this.host.time.step(world.fixedStep);
      game.update(world.fixedStep);
    } else game.reconcile();
    // Paused means paused, including the part you can hear. The root gain
    // rather than the context, which the preview is sharing.
    audioOf(world)?.setSuspended(playState !== 'playing');
  }

  /**
   * Starts and stops the game in response to the transport buttons.
   *
   * The world is created here rather than in a React component because it
   * draws through this renderer, and this document only gets one: a second
   * `WebGPURenderer` in the same frame destroys this one's output target every
   * frame. It has a canvas of its own, though — the game's, on the Viewport's
   * stage.
   */
  watch(): void {
    const { play, project } = this.services;
    let previous = play.store.getState().playState;
    // What a Play tuned is against the scene it ran: another scene in the
    // window drops it, its offer at Stop included.
    let sceneId = project.store.getState().sceneId;
    this.unsubscribeScene = project.store.subscribe((state) => {
      if (state.sceneId === sceneId) return;
      sceneId = state.sceneId;
      play.dropTuning();
    });

    this.unsubscribePlayState = play.store.subscribe((state) => {
      const next = state.playState;
      if (next === previous) return;

      const wasStopped = previous === 'stopped';
      previous = next;

      if (next === 'stopped') this.endPlay();
      else if (wasStopped) {
        // Taken away at the press, before anything is awaited: it is about the
        // Play this one replaces, whether or not this one goes any better.
        this.failure.dismiss();
        this.session += 1;
        play.setGameShown(false);
        // Named from the press, before the compile and the load: what starts
        // is the window's scene, from Prefab Mode too.
        play.setRunningScene(project.store.getState().sceneId);
        // What the last Play tuned is about a game that has gone.
        play.dropTuning();
        this.host.onPlayPressed();
        void this.beginPlay(this.session);
      }
    });
  }

  /**
   * One start, from the press to the first world.
   *
   * Every await is followed by asking whether this start is still the one
   * somebody waits for (`session`), and one `try` holds the whole of it, leaving
   * Prefab Mode included. That first await used to sit outside the `try`: a
   * prefab that failed to save rejected out of `void this.beginPlay()` as an
   * unhandled rejection, the transport left on Play with no game ever to come.
   */
  private async beginPlay(session: number): Promise<void> {
    const current = () => this.session === session;
    const play = this.services.play;
    try {
      // Play means run the game, and a prefab on its own is not one — it usually
      // has no camera and no light, so it would come up black and warn about it.
      // Closing saves the prefab, so nothing is lost by leaving on the way.
      // Awaited only when one is open: the press reads its inputs and starts
      // the compile in the same turn otherwise, as it always has.
      const { documents } = this.services;
      if (selectPrefabOpen(documents.store.getState())) await documents.closePrefabs();
      // Stopped while Prefab Mode was being left: `endPlay` has run already, and
      // nothing after it would clear what is taken below — every launch would
      // send a scene the person has since gone on editing.
      if (!current()) return;

      // Read at the press, before anything runs. The materials, prefabs and
      // settings used to be read after the compile; they are read here with
      // the scene, so a launch made during Play sends exactly what Play
      // started from.
      //
      // The entry keeps the document itself, with no copy taken: the scene
      // lock holds it still until Stop. It is what a restarted level is
      // answered with — copied by the scene source at every read — and what a
      // launch made during Play sends.
      const inputs = readPlayInputs(this.services);
      // The values `inputs.settings` holds, as this window read them: what
      // the world below is built with.
      const settings = this.services.settings.store.getState().project;
      play.setRunning(inputs);

      // Compiled fresh on every Play, so editing a script and pressing Play is
      // the whole loop — no build step to remember.
      const { scripts, project } = this.services;
      const compiled = await scripts.build();
      if (!current()) return;
      if (!compiled) {
        // Refused rather than started, as Unity refuses to enter play mode on a
        // compile error. Starting anyway means playing a build that does not
        // match the code on screen.
        //
        // Said in a toast, where the person is looking. It used to go into the
        // problems laid over the running game — and there is no running game
        // after a refusal, so nothing was ever said. The errors themselves are
        // in the Console already: the build writes them there.
        play.stop();
        const count = scripts.store.getState().errors.length;
        this.sayFailure(
          'Scripts did not compile',
          `${count} ${count === 1 ? 'error' : 'errors'}, listed in the Console.`,
        );
        return;
      }

      // A game rather than a world alone, so a script can move to another
      // scene while playing in the editor — a menu that starts a level has to
      // be testable without exporting a build first. The scene it starts on is
      // the document being edited, not `startScene`: pressing Play means "run
      // what is on screen".
      const source = playSceneSource(this.host.registries, project, inputs.entry, (path) =>
        this.services.host.project.readScene(path),
      );
      const game = new Game({
        source,
        registries: this.host.registries,
        // The classes of the bundle just compiled, which every scene this game
        // moves to runs.
        scripts: scripts.store.getState().scripts,
        // The window's own: the game holds what the edit view already loaded,
        // and its materials are copies of its own.
        assets: this.host.assets,
        time: this.host.time,
        // The project's at the press, as a launch sends them: the world reads
        // its own (the clock, shadows, batching, physics, the loading scene),
        // while the renderer it draws on keeps what the edit view was made with.
        settings,
        // Without this a mesh linked to a material asset would play with its
        // embedded material — the scene would look different the moment you
        // pressed Play, for no reason the author could see.
        materials: documentsOf(inputs.libraries, materialKind),
        // And without this a collider linked to a physics material would play
        // with its own values, for the same unseen reason.
        physicsMaterials: documentsOf(inputs.libraries, physicsMaterialKind),
        prefabs: documentsOf(inputs.libraries, prefabKind),
        // Play mode draws on this same renderer, so the running scene captures
        // its sky on the device the editor already holds.
        renderer: this.host.renderer,
        // The game's own canvas. The two views had to share one until they
        // could be drawn separately, and sharing it is what made pressing Play
        // hand the editor's pointer handling over to the game's.
        element: this.host.gameView.canvas,
        view: this.host.gameHost,
        // And the keys typed into it alone, while it holds the focus. The
        // editor is the same page: heard window-wide, a space typed in the
        // Console during Play made the player jump, and never reached the
        // field, since the game keeps Space and the arrows from the browser.
        input: { keys: 'element' },
        // The editor's one context, shared with the preview and kept apart from
        // it by a root gain each. `undefined` where there is no Web
        // Audio, which makes the game silent rather than broken.
        audioContext: this.services.audio.context() ?? undefined,
      });
      this.game = game;
      // What was applied before it started, it loads as it is now.
      this.reloadsSeen = this.services.assets.store.getState().reloads.count;

      // A copy of the document, through the door a restart takes — never the
      // document. A script's `this.entity` is the entity the game is handed,
      // and a property's value is the scene's own (a `vec3` is an array):
      // handed the document, a script wrote the editor's scene, silently while
      // it had not been edited since it was opened, and with a `TypeError` that
      // disabled the script once immer had frozen it, where the same script
      // works in the exported player. Still one copy per Play: it used to be
      // taken for Stop, and is taken for the game.
      //
      // Not the expansion: the game expands every scene it runs, and handing
      // it one already expanded would do the work twice. Under its name, which
      // is what a script comparing `scenes.current` reads. It is the indicative
      // half of a scene's identity — and a script that wants the stable half
      // can name the id instead.
      await game.start(inputs.entry.name, await source.read(inputs.entry.name));
      // Stopped while the world was being built — the physics module and every
      // model the scene needs. That Stop took this game down, since it was
      // `this.game` by then, and `start`, finding it disposed, threw the world
      // away: there is nothing left to hand over.
      if (!current()) return;
      const world = game.world;
      if (!world) return;

      // A script may switch scenes at any point; the viewport follows the one
      // the game runs, in its one world. Each one by
      // its id, whatever the game asked for it by; the scene list is read as
      // it is at each change, a scene added meanwhile included.
      const sceneIdOf = (asked: string) => playSceneId(inputs.entry, project.store.getState().scenes, asked);
      game.onSceneChanged = (asked, next) => this.run(next, sceneIdOf(asked), inputs.entry.id);
      this.run(world, sceneIdOf(inputs.entry.name), inputs.entry.id);
      // Pressing Play is the user gesture, which is the only moment a browser
      // will start an audio context. Missing it means a game that is silent
      // until something else happens to be clicked, with nothing to say why.
      void audioOf(world)?.unlock();
    } catch (cause) {
      // A start nobody waits for any more says nothing: whatever it would say is
      // about a Play the person has already stopped or pressed again.
      if (!current()) return;
      // The message for the Console, the stack for devtools — the Console writes
      // an error as its name and message.
      console.error('[play] The game could not start:', cause);
      // Said in a toast, and the edit view kept. A throw here used to be
      // written as the renderer's failure, which took the whole Viewport over
      // with "The renderer failed to start." for good, over a renderer that
      // worked.
      play.stop();
      this.sayFailure('The game could not start', formatLogArgs([cause]).split('\n')[0] ?? '');
    }
  }

  /**
   * The frame loop has just drawn the running game. The first time, the game
   * has a frame of its own to take the edit image's place with; before there
   * is a world there was nothing to draw, and this says nothing.
   */
  gameDrawn(): void {
    if (this.world === null || this.services.play.store.getState().gameShown) return;
    this.services.play.setGameShown(true);
  }

  /**
   * Draws the game's world, and publishes which scene it runs, `sceneId`: at
   * its start, and each time a script moves it to another scene.
   *
   * Its problems are published here, at each change: what the world found as
   * the scene started — no camera, no light, a body with no collider — which
   * goes into `warnings` without `onWarning` hearing of it, then whatever it
   * raises later. The game clears those of the scene left as it goes, so they
   * are never listed over the next one's. The exported player says them again
   * at every scene; so does this.
   *
   * `entryId` is the scene Play started from: the window's, the one the
   * Inspector tunes.
   */
  private run(world: World, sceneId: SceneId | null, entryId: SceneId): void {
    const play = this.services.play;
    this.world = world;
    play.setRunningScene(sceneId);
    // The Inspector tunes the window's scene: another scene's world is handed
    // nothing, and the window's, restarted or come back to, all of it.
    play.setTuningWorld(
      sceneId !== null && sceneId === entryId ? { world, scene: this.services.documents.expanded().scene } : null,
    );
    // A copy, and a live subscription: warnings raised later must reach the
    // panel, and React only redraws on a new reference.
    world.onWarning = (warnings) => play.setWarnings(warnings);
    play.setWarnings([...world.warnings]);
    this.syncAspect(world);
  }

  /**
   * Says why Play stopped as soon as it was pressed, in one error toast: it
   * stays until it is dismissed, or until the next press replaces the Play it
   * is about. The details are in the Console, which it offers — the Console is
   * also in the Window menu, so the toast is never the only way there.
   */
  private sayFailure(title: string, description: string): void {
    this.failure.show({
      kind: 'error',
      title,
      description,
      actions: [
        { label: 'Show Console', primary: true, onClick: () => this.services.ui.requestConsole() },
      ],
    });
  }

  private endPlay(): void {
    // Whatever start is still under way is one nobody waits for now.
    this.session += 1;
    // The game owns the world once playing; disposing both would tear the
    // same one down twice.
    this.game?.dispose();
    this.game = null;
    this.world = null;
    const play = this.services.play;
    play.setRunning(null);
    play.setTuningWorld(null);
    // What the Play tuned, offered back now that the document can take it.
    play.offerTuning(() => keepTunedValues(this.host.registries, this.services));
    this.host.onPlayStopped();
    play.setWarnings([]);
    play.setGameShown(false);
    play.setRunningScene(null);

  }

  /** Hands the running game the shape of the canvas it is drawn in. */
  syncAspect(world: World): void {
    if (!this.host.gameView.visible) return;
    world.cameras.setAspect(this.host.gameView.width / this.host.gameView.height);
  }

  /** Stops the game and unsubscribes. The session is not usable afterwards. */
  dispose(): void {
    this.unsubscribePlayState?.();
    this.unsubscribeScene?.();
    this.session += 1;
    // The game owns the world, its loads in flight and their holds. Disposing
    // the world alone left the rest alive, along with the `Input` listening on
    // a canvas that is about to go away. And the game alone: the world is the
    // game's, and disposing it again freed its physics world a second time,
    // which Rapier answers by throwing — out of a teardown with the renderer
    // and the rest of the viewport still to go.
    this.game?.dispose();
    this.game = null;
    this.world = null;
    this.services.play.setRunning(null);
    this.services.play.setRunningScene(null);
  }
}

/**
 * What Play runs, read from the window in one place: the scene with every open
 * prefab's unsaved edits composed in — without leaving Prefab Mode or saving
 * anything, which Play does on its way in but a launch may not —, the
 * libraries, the settings. A device launch reads the same, so that a phone runs
 * what Play would.
 *
 * `entry.scene` is the document itself, not a copy: immer never changes a
 * published document in place, and from the press of Play the scene lock holds
 * it still, so Play keeps it as it is. Whoever hands it on copies it — the
 * scene source for the game, the main process across IPC.
 */
export function readPlayInputs({
  documents,
  project,
  assets,
}: Pick<ViewportServices, 'documents' | 'project' | 'assets'>): LaunchSnapshot {
  const { project: file, sceneId } = project.store.getState();
  const { scene, prefabs } = documents.composed();
  // Every library kind's, a module's included: what of them a world runs is its
  // own to take, and a device is sent what Play holds.
  const libraries: Libraries = new Map(
    [...assets.store.getState().libraries].map(([kind, held]) => [
      kind,
      { format: held.format, documents: kind === prefabKind.id ? prefabs : held.documents },
    ]),
  );
  return {
    version: LAUNCH_SNAPSHOT_VERSION,
    // The window's id, never the document's: the window's is the one the
    // project's scene list and every reference use. The document's own is
    // only a fallback for a window with no project, which a test alone reaches.
    entry: { id: sceneId ?? scene.id, name: currentSceneName(project), scene },
    libraries,
    settings: file?.settings ?? {},
  };
}

/**
 * What a device launch sends: while the editor plays, what Play started from —
 * never a world the running game has mutated, nor an edit made since;
 * otherwise what Play would run now.
 */
export function launchSnapshot(services: Pick<ViewportServices, 'play' | 'documents' | 'project' | 'assets'>): LaunchSnapshot {
  return services.play.running() ?? readPlayInputs(services);
}

/**
 * Writes what the Play tuned into the scene as one undo step, once stopped,
 * and drops it: each field where the Inspector writes it when stopped, an
 * instance's as its override, over whatever the document holds now; and each
 * tuned asset to its file. A component gone since is passed by, and so is an
 * asset. One Cmd+Z takes all of it back, the files included.
 *
 * A component's fields are written whole, each as tuned: written one value at a
 * time, a radius tuned under a tuned shape went into an instance's override
 * built from the shape the document held before, as the expansion still had it.
 *
 * Over the window's services rather than Play's own: the documents take Play,
 * so Play cannot write them.
 */
export function keepTunedValues(
  registries: CoreRegistries,
  { play, documents, assets, notifications }: Pick<ViewportServices, 'play' | 'documents' | 'assets' | 'notifications'>,
): void {
  if (documents.locked() || !play.hasTuning()) return;
  const { tuned, tunedAssets } = play.store.getState();
  const { scene } = documents.expanded();
  const writes: { entityId: EntityId; componentId: ComponentId; key: string; value: unknown }[] = [];
  for (const { entityId, componentId, path } of tuned) {
    const [key] = path;
    const seen = writes.some(
      (write) => write.entityId === entityId && write.componentId === componentId && write.key === key,
    );
    const component = findComponentById(scene, entityId, componentId);
    if (key === undefined || seen || !component) continue;
    writes.push({ entityId, componentId, key, value: Reflect.get(play.withTuned(entityId, component), key) });
  }

  const files = [...tunedAssets].flatMap(([asset, { kind, values: after }]): FileWrite[] => {
    const before = assets.values(kind, asset);
    return before ? [{ kind, asset, name: assets.byId(asset)?.name ?? 'an asset', before, after }] : [];
  });
  documents.mutate(
    'Keep tuned values',
    (draft) => {
      for (const { entityId, componentId, key, value } of writes) {
        writeComponentPath(registries, notifications, scene, draft, entityId, componentId, [key], value);
      }
    },
    { writes: files },
  );
  play.dropTuning();
}
