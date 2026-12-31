import type {
  AssetId,
  AssetKind,
  ComponentDoc,
  ComponentId,
  EntityId,
  Libraries,
  SceneDoc,
  SceneId,
  SettingsJson,
} from '@three-studio/core';
import type { World } from '@three-studio/runtime';
import type { ReadonlyStore } from './store';

/*
 * The play service's shape, apart from the factory that makes it
 * (`createPlayService.ts`).
 *
 * Every service is handed to the viewport, so the viewport's types name this
 * one; and the factory reaches the commands, which name the services in turn.
 * Were both in one file, the types alone would close a loop — the services
 * naming Play, Play naming the commands, the commands naming the services —
 * which the architecture test refuses.
 */

/** Stopped, running, or running with time held still. */
export type PlayState = 'stopped' | 'playing' | 'paused';

/**
 * Whether the scene document is held still: from the press of Play until Stop,
 * paused included. The one rule every guard asks (`state/sceneLock.ts`).
 */
export function sceneLocked(playState: PlayState): boolean {
  return playState !== 'stopped';
}

/** A value tuned during Play, at a path of one component, as the Inspector wrote it. */
export interface Tuned {
  readonly entityId: EntityId;
  readonly componentId: ComponentId;
  readonly path: readonly string[];
  readonly value: unknown;
}

/** An asset's values as tuned during Play, and the kind they are written back to the file as. */
export interface TunedAsset {
  readonly kind: AssetKind;
  readonly values: object;
}

/**
 * What Play runs, read once at the press: the scene under the window's id and
 * name for it, every library's documents, the project's settings as overrides
 * by id. Whoever runs the game somewhere else runs this, or shows something
 * Play would not.
 */
export interface PlayInputs {
  readonly entry: { readonly id: SceneId; readonly name: string; readonly scene: SceneDoc };
  readonly libraries: Libraries;
  readonly settings: SettingsJson;
}

export interface PlayFacts {
  readonly playState: PlayState;
  /**
   * Whether the running session asked for the whole screen: Play Full Screen
   * sets it, Stop clears it. The Viewport's stage holds the screen while it is
   * set, and leaving the screen ends the session, as it does in Unreal.
   */
  readonly fullScreen: boolean;
  /** Step One Frame was asked for while paused; the frame loop takes it once. */
  readonly stepRequested: boolean;
  /**
   * The running scene's set-up problems, e.g. a scene with no camera: published
   * anew each time a scene starts running — a script's change of scene
   * included — and empty while stopped. Nothing else goes here: a Play that
   * fails to start never runs a scene, and says so in a toast.
   */
  readonly warnings: readonly string[];
  /**
   * Whether the running game has drawn a frame: false from the press of Play
   * and at Stop.
   *
   * What puts the game's canvas on top. Until then the Viewport holds the edit
   * image under "Starting…" while the game draws its first frame unseen: the
   * game's canvas used to come on top at the press, showing whatever the last
   * session had left in it — the last frame of another scene, for the whole of
   * the start. Written by the play session, when the frame loop says it drew.
   */
  readonly gameShown: boolean;
  /**
   * The scene the game runs, by id: from the press of Play the one it starts
   * from, then each one it moves to — a script's change of scene, and the
   * project's loading scene while it shows. `null` while stopped.
   *
   * An id whatever the game was asked for. The runtime knows a scene by what it
   * was asked for — Play's first scene by its name, the loading scene by the
   * id the settings hold, a script's by whatever the script named — so the play
   * session resolves each one into an id as it activates, and whoever shows it
   * looks the name up in the scene list: a scene renamed meanwhile is shown by
   * its new name.
   */
  readonly runningScene: SceneId | null;
  /**
   * Whether the game's canvas holds the focus, in a window that has it: the
   * game hears keys only then. Written by the viewport from the canvas's own
   * focus and blur.
   */
  readonly gameHasKeys: boolean;
  /** Whether the pointer is locked to the game's canvas. Written by the viewport. */
  readonly gameHasMouse: boolean;
  /**
   * What this Play tuned, in the order it was written. A write at a path
   * replaces those at it or under it, and goes last: a kind chosen, then a
   * radius set, kept in place, would write the radius first and lose it under
   * the whole shape.
   */
  readonly tuned: readonly Tuned[];
  /** The assets tuned during Play, by asset id. */
  readonly tunedAssets: ReadonlyMap<AssetId, TunedAsset>;
  /** Moves with every tune, for the Inspector, whose rows read what was tuned. */
  readonly tuningRevision: number;
}

/**
 * Play, Pause and Stop, what the running game tells the window, and what a
 * Play tunes.
 *
 * The transport's state and the game's facts were two stores — the editor's
 * and the viewport's — and what was tuned a third, each a module of its own
 * that Play, the panels and the commands imported. One store now, the window's,
 * written only through these methods.
 */
export interface PlayService {
  readonly store: ReadonlyStore<PlayFacts>;

  /**
   * From stopped, locks the scene document — this state is the lock, so before
   * anything is awaited no write slips in between the press and the start —
   * and runs the game.
   */
  play(options?: { readonly fullScreen?: boolean }): void;
  /** Pause while running, Resume while paused; nothing while stopped. */
  togglePause(): void;
  /** Takes the refusal away and stops the game, which unlocks the document. */
  stop(): void;
  /** Advances one frame while paused. Consumed by the viewport's loop. */
  requestStep(): void;
  consumeStep(): boolean;

  setWarnings(warnings: readonly string[]): void;
  setGameShown(shown: boolean): void;
  setRunningScene(id: SceneId | null): void;
  setGameHasKeys(has: boolean): void;
  setGameHasMouse(has: boolean): void;

  /** The inputs of the game Play started, from its start until Stop; `null` otherwise. */
  running(): PlayInputs | null;
  setRunning(inputs: PlayInputs | null): void;

  /**
   * Says a gesture refused while the game runs: one warning, never stacked,
   * with Stop on it, gone at Stop. What the document's lock calls.
   */
  refuse(): void;

  /**
   * Records a value of `component`, as the Inspector shows it, as tuned, and
   * hands the running game the component with it.
   */
  tuneComponentField(entityId: EntityId, component: ComponentDoc, path: readonly string[], value: unknown): void;
  /**
   * Records a value of an asset an object is filled by as tuned, at `path`
   * inside it, and has the running game play the asset with it. The file is not
   * written.
   */
  tuneLinkedAsset(kind: AssetKind, assetId: AssetId, path: readonly string[], value: unknown): void;
  /** The component as the Inspector shows it: during Play with what was tuned on it, otherwise as it is. */
  tunedComponent<C extends ComponentDoc>(entityId: EntityId, component: C): C;
  /** The component with what was tuned on it, the game running or not: what keeping the values writes. */
  withTuned<C extends ComponentDoc>(entityId: EntityId, component: C): C;
  /** An asset's values as tuned during Play, or as the project holds them; `null` for an id it lacks. */
  tunedAssetValues(kind: AssetKind, assetId: AssetId): object | null;
  /** Whether something tuned waits to be kept. */
  hasTuning(): boolean;
  /** Drops what was tuned, and its offer. */
  dropTuning(): void;
  /** At Stop, when something was tuned: the toast offering to keep it, which `keep` does. */
  offerTuning(keep: () => void): void;
  /**
   * The running game's world from now on, with the window's scene expanded while
   * it runs that one, or `null` for no game: handed what was tuned so far, the
   * components of that scene with it alone, which it takes before its next tick.
   */
  setTuningWorld(tuning: { readonly world: World; readonly scene: SceneDoc | null } | null): void;
}
