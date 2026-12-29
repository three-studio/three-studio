import {
  findComponentById,
  type ComponentDoc,
  type EntityId,
  type LaunchSnapshot,
  type SceneDoc,
} from '@three-studio/core';
import type { World } from '@three-studio/runtime';
import { produce } from 'immer';
import { createStore } from 'zustand';
import { writePath } from '../commands/sceneCommands';
import type { AssetsService } from './assets';
import type { NotificationsService } from './notifications';
import { sceneLocked, type PlayFacts, type PlayService } from './play';

/*
 * What a Play tunes: the rows the Inspector leaves enabled while the game runs,
 * those of the fields a type marks `tunable`, and the assets the objects among
 * them are filled by.
 *
 * Here and in the running world, and never in the document. From the press of
 * Play to Stop nothing writes the scene (`state/sceneLock.ts`), and a tuned
 * value is no exception, so the lock stays whole; Stop offers the values back,
 * to be written then through the document's ordinary writes.
 *
 * It names no type and no physics: a tuned component is put into the running
 * world's document, its own copy, and a tuned asset's values set on that world
 * (`World.putComponent`, `World.setAssetValues`); what the game built from
 * them takes them as it takes any edit of that document, at the world's next
 * pass.
 */

/**
 * The window's play service. Its state is the scene lock, which the documents
 * read (`sceneLocked`); it reads no document back, which the documents taking
 * it would make a loop. What Play runs, and what a tune is kept as, are read
 * over the window's services by the viewport (`viewport/PlaySession.ts`).
 */
export function createPlayService({
  assets,
  notifications,
}: {
  readonly assets: AssetsService;
  readonly notifications: NotificationsService;
}): PlayService {
  const store = createStore<PlayFacts>()(() => ({
    playState: 'stopped',
    fullScreen: false,
    stepRequested: false,
    warnings: [],
    gameShown: false,
    runningScene: null,
    gameHasKeys: false,
    gameHasMouse: false,
    tuned: [],
    tunedAssets: new Map(),
    tuningRevision: 0,
  }));
  const locked = (): boolean => sceneLocked(store.getState().playState);

  /**
   * One toast for every refusal, replaced where it stands: Delete held down
   * during Play would otherwise stack copies that say nothing more than one,
   * and push everything else off the five the stack holds. Gone at Stop.
   */
  const refusal = notifications.slot();
  /** The offer at Stop: one toast, replaced where it stands. */
  const offer = notifications.slot();
  /** The inputs of the game Play started; `null` while stopped. */
  let running: LaunchSnapshot | null = null;
  /**
   * The running game's world, which a tune reaches, and the window's scene
   * expanded while it runs that one, where a tuned component is found by its
   * ids; `null` while no game runs.
   */
  let tuning: { readonly world: World; readonly scene: SceneDoc | null } | null = null;

  /** The component with what was tuned on it, the game running or not. */
  const withTuned = <C extends ComponentDoc>(entityId: EntityId, component: C): C => {
    const tuned = store.getState().tuned.filter((value) => value.entityId === entityId && value.componentId === component.id);
    if (tuned.length === 0) return component;
    return produce(component, (draft) => {
      for (const { path, value } of tuned) writePath(draft, path, value);
    });
  };

  /**
   * Puts a component, with what was tuned on it, into the running game's
   * document. What the game built from it takes it at the next pass, and a
   * component it built nothing from changes nothing: which types the world
   * builds is the world's to know. An entity the game destroyed takes nothing.
   */
  const handTo = (running: World, entityId: EntityId, component: ComponentDoc): void => {
    running.putComponent(entityId, service.tunedComponent(entityId, component));
  };

  const service: PlayService = {
    store,

    play(options) {
      // The lock is this state: whoever hears the press — the session that
      // starts the game, the panels that grey their rows — finds the document
      // locked.
      store.setState({ playState: 'playing', fullScreen: options?.fullScreen ?? false });
    },
    togglePause() {
      const { playState } = store.getState();
      if (playState === 'playing') store.setState({ playState: 'paused' });
      else if (playState === 'paused') store.setState({ playState: 'playing' });
    },
    stop() {
      // The refusal goes with the lock: it stays true until Stop, and no longer.
      refusal.dismiss();
      store.setState({ playState: 'stopped', fullScreen: false });
    },
    requestStep: () => store.setState({ stepRequested: true }),
    consumeStep() {
      if (!store.getState().stepRequested) return false;
      store.setState({ stepRequested: false });
      return true;
    },

    setWarnings: (warnings) => store.setState({ warnings }),
    setGameShown: (gameShown) => store.setState({ gameShown }),
    setRunningScene: (runningScene) => store.setState({ runningScene }),
    setGameHasKeys: (gameHasKeys) => store.setState({ gameHasKeys }),
    setGameHasMouse: (gameHasMouse) => store.setState({ gameHasMouse }),

    running: () => running,
    setRunning(inputs) {
      running = inputs;
    },

    refuse() {
      refusal.show({
        kind: 'warning',
        title: 'Stop the game to edit the scene',
        actions: [{ label: 'Stop', primary: true, onClick: () => service.stop() }],
      });
    },

    tuneComponentField(entityId, component, path, value) {
      const componentId = component.id;
      store.setState((state) => ({
        tuned: [
          ...state.tuned.filter(
            (tuned) => tuned.entityId !== entityId || tuned.componentId !== componentId || !within(tuned.path, path),
          ),
          { entityId, componentId, path, value },
        ],
        tuningRevision: state.tuningRevision + 1,
      }));
      if (tuning?.scene) handTo(tuning.world, entityId, component);
    },

    /*
     * Whatever the game built with the asset takes it — every collider linking
     * a physics material, every mesh wearing a material —, as every one takes an
     * edit of its file when stopped, whatever scene the game runs: an asset is
     * the project's.
     */
    tuneLinkedAsset(kind, assetId, path, value) {
      const base = service.tunedAssetValues(kind, assetId);
      if (!base) return;
      const values = structuredClone(base);
      writePath(values, path, value);
      store.setState((state) => ({
        tunedAssets: new Map(state.tunedAssets).set(assetId, { kind, values }),
        tuningRevision: state.tuningRevision + 1,
      }));
      tuning?.world.setAssetValues(assetId, values);
    },

    /*
     * So after Stop the Inspector shows the document again, while the values
     * tuned wait to be kept.
     *
     * By entity and component id: an expanded prefab keeps its components' own
     * ids under each instance's entity, so a component id alone repeats.
     */
    tunedComponent: (entityId, component) => (locked() ? withTuned(entityId, component) : component),
    withTuned,

    tunedAssetValues(kind, assetId) {
      const tuned = locked() ? store.getState().tunedAssets.get(assetId)?.values : undefined;
      return tuned ?? assets.values(kind, assetId);
    },

    hasTuning() {
      const { tuned, tunedAssets } = store.getState();
      return tuned.length > 0 || tunedAssets.size > 0;
    },

    /*
     * At the next press of Play, when the window shows another scene — the
     * values are against the scene Play ran —, and once kept.
     */
    dropTuning() {
      offer.dismiss();
      store.setState((state) => ({ tuned: [], tunedAssets: new Map(), tuningRevision: state.tuningRevision + 1 }));
    },

    /*
     * And Edit ▸ Keep Tuned Values until the next Play or until the window
     * shows another scene: a toast is never the only way to something.
     * Ignored, the values are dropped then.
     */
    offerTuning(keep) {
      if (!service.hasTuning()) return;
      const { tuned, tunedAssets } = store.getState();
      const entities = new Set(tuned.map(({ entityId }) => entityId)).size;
      const on = [
        entities > 0 ? `${entities} ${entities === 1 ? 'entity' : 'entities'}` : null,
        tunedAssets.size > 0 ? `${tunedAssets.size} ${tunedAssets.size === 1 ? 'asset' : 'assets'}` : null,
      ].filter((part) => part !== null);
      offer.show({
        kind: 'info',
        title: 'Keep the values tuned during Play?',
        description: `Tuned on ${on.join(' and ')}. Edit ▸ Keep Tuned Values keeps them until the next Play.`,
        duration: null,
        actions: [{ label: 'Keep', primary: true, onClick: keep }],
      });
    },

    /*
     * A game that restarts the scene, or comes back to it, keeps what this Play
     * tuned.
     */
    setTuningWorld(next) {
      tuning = next;
      if (!next) return;
      const { world, scene } = next;
      const { tuned, tunedAssets } = store.getState();
      for (const [assetId, asset] of tunedAssets) world.setAssetValues(assetId, asset.values);
      const handed = new Set<string>();
      for (const { entityId, componentId } of tuned) {
        const key = JSON.stringify([entityId, componentId]);
        if (handed.has(key)) continue;
        handed.add(key);
        const component = scene && findComponentById(scene, entityId, componentId);
        if (component) handTo(world, entityId, component);
      }
      world.reconcile();
    },
  };
  return service;
}

/** Whether `path` is `prefix` or lies under it. */
function within(path: readonly string[], prefix: readonly string[]): boolean {
  return prefix.length <= path.length && prefix.every((key, i) => path[i] === key);
}
