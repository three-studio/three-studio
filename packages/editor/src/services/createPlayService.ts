import {
  LAUNCH_SNAPSHOT_VERSION,
  createPhysicsSettings,
  createRenderingSettings,
  findComponentById,
  type ComponentDoc,
  type ComponentId,
  type CoreRegistries,
  type EntityId,
  type LaunchSnapshot,
} from '@three-studio/core';
import type { World } from '@three-studio/runtime';
import { produce } from 'immer';
import { createStore } from 'zustand';
import { writeComponentPath, writePath } from '../commands/sceneCommands';
import { currentSceneName } from '../commands/sceneFiles';
import { useDocumentStore } from '../state/documentStore';
import { expandedScene } from '../state/expansion';
import { composedPrefabMode } from '../state/prefabModeStore';
import type { ViewportServices } from '../viewport/viewportServices';
import type { PlayFacts, PlayService } from './play';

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
 * The window's play service. The document's lock is pushed from here: the
 * document is a module store until it has a service of its own, and asking
 * this one back would make it reach the window's services.
 */
export function createPlayService(
  registries: CoreRegistries,
  { project, assets, notifications }: Pick<ViewportServices, 'project' | 'assets' | 'notifications'>,
): PlayService {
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
  const locked = (): boolean => store.getState().playState !== 'stopped';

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
   * The world running the window's scene, which a tune reaches; `null` while
   * the game runs another scene, or none.
   */
  let world: World | null = null;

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
  const handTo = (running: World, entityId: EntityId, componentId: ComponentId): void => {
    const component = findComponentById(expandedScene(registries).scene, entityId, componentId);
    if (component) running.putComponent(entityId, service.tunedComponent(entityId, component));
  };

  const service: PlayService = {
    store,

    play(options) {
      // The lock first: whoever hears the press — the session that starts the
      // game, the panels that grey their rows — finds the document locked.
      if (!locked()) useDocumentStore.getState().lock(service);
      store.setState({ playState: 'playing', fullScreen: options?.fullScreen ?? false });
    },
    togglePause() {
      const { playState } = store.getState();
      if (playState === 'playing') store.setState({ playState: 'paused' });
      else if (playState === 'paused') store.setState({ playState: 'playing' });
    },
    stop() {
      // Unlocked before Stop is heard, as the press locks before it: what Stop
      // starts — the tuned values offered back — finds the document writable.
      // The refusal goes with the lock: it stays true until Stop, and no
      // longer.
      useDocumentStore.getState().unlock();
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

    /*
     * In Prefab Mode, the scene the prefab was opened from, with every open
     * prefab's unsaved edits composed in — without leaving the mode or saving
     * anything, which Play does on its way in but a launch may not.
     *
     * `entry.scene` is the document itself, not a copy: immer never changes a
     * published document in place, and from the press of Play the scene lock
     * holds it still, so Play keeps it as it is. Whoever hands it on copies it
     * — the scene source for the game, the main process across IPC.
     */
    readInputs() {
      const { project: file, sceneId } = project.store.getState();
      const { materials, physicsMaterials, prefabs } = assets.store.getState();
      const composed = composedPrefabMode();
      const scene = composed?.scene ?? useDocumentStore.getState().scene;
      return {
        version: LAUNCH_SNAPSHOT_VERSION,
        // The window's id, never the document's: the window's is the one the
        // project's scene list and every reference use. The document's own is
        // only a fallback for a window with no project, which a test alone reaches.
        entry: { id: sceneId ?? scene.id, name: currentSceneName(project), scene },
        materials,
        physicsMaterials,
        prefabs: composed?.prefabs ?? prefabs,
        rendering: file?.settings.rendering ?? createRenderingSettings(),
        physics: file?.settings.physics ?? createPhysicsSettings(),
        loadingScene: file?.settings.loadingScene ?? null,
      };
    },
    launchSnapshot: () => running ?? service.readInputs(),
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

    tuneComponentField(entityId, componentId, path, value) {
      store.setState((state) => ({
        tuned: [
          ...state.tuned.filter(
            (tuned) => tuned.entityId !== entityId || tuned.componentId !== componentId || !within(tuned.path, path),
          ),
          { entityId, componentId, path, value },
        ],
        tuningRevision: state.tuningRevision + 1,
      }));
      if (world) handTo(world, entityId, componentId);
    },

    /*
     * Whatever the game built with the asset takes it — every collider linking
     * a physics material —, as every one takes an edit of its file when
     * stopped.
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
      world?.setAssetValues(assetId, values);
    },

    /*
     * So after Stop the Inspector shows the document again, while the values
     * tuned wait to be kept.
     *
     * By entity and component id: an expanded prefab keeps its components' own
     * ids under each instance's entity, so a component id alone repeats.
     */
    tunedComponent: (entityId, component) => (locked() ? withTuned(entityId, component) : component),

    tunedAssetValues(kind, assetId) {
      const tuned = locked() ? store.getState().tunedAssets.get(assetId)?.values : undefined;
      return tuned ?? assets.values(kind, assetId);
    },

    hasTuning() {
      const { tuned, tunedAssets } = store.getState();
      return tuned.length > 0 || tunedAssets.size > 0;
    },

    /*
     * Each field where the Inspector writes it when stopped, an instance's as
     * its override, over whatever the document holds now; and each tuned asset
     * to its file. A component gone since is passed by, and so is an asset.
     * One Cmd+Z takes all of it back, the files included.
     *
     * A component's fields are written whole, each as tuned: written one value
     * at a time, a radius tuned under a tuned shape went into an instance's
     * override built from the shape the document held before, as the expansion
     * still had it.
     */
    keepTuning() {
      if (locked() || !service.hasTuning()) return;
      const { tuned, tunedAssets } = store.getState();
      const { scene } = expandedScene(registries);
      const writes: { entityId: EntityId; componentId: ComponentId; key: string; value: unknown }[] = [];
      for (const { entityId, componentId, path } of tuned) {
        const [key] = path;
        const seen = writes.some(
          (write) => write.entityId === entityId && write.componentId === componentId && write.key === key,
        );
        const component = findComponentById(scene, entityId, componentId);
        if (key === undefined || seen || !component) continue;
        writes.push({ entityId, componentId, key, value: Reflect.get(withTuned(entityId, component), key) });
      }

      const files = [...tunedAssets].flatMap(([assetId, { kind, values: after }]) => {
        const before = assets.values(kind, assetId);
        return before ? [{ kind, assetId, before, after }] : [];
      });
      const save = (which: 'before' | 'after') => {
        for (const file of files) void assets.saveValues(file.kind, file.assetId, file[which]);
      };
      save('after');
      useDocumentStore.getState().mutate(
        'Keep tuned values',
        (draft) => {
          for (const { entityId, componentId, key, value } of writes) {
            writeComponentPath(registries, notifications, draft, entityId, componentId, [key], value);
          }
        },
        files.length === 0 ? undefined : { external: { apply: () => save('after'), revert: () => save('before') } },
      );
      service.dropTuning();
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
    offerTuning() {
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
        actions: [{ label: 'Keep', primary: true, onClick: () => service.keepTuning() }],
      });
    },

    /*
     * A game that restarts the scene, or comes back to it, keeps what this Play
     * tuned.
     */
    setTuningWorld(next) {
      world = next;
      if (!next) return;
      const { tuned, tunedAssets } = store.getState();
      for (const [assetId, asset] of tunedAssets) next.setAssetValues(assetId, asset.values);
      const handed = new Set<string>();
      for (const { entityId, componentId } of tuned) {
        const key = JSON.stringify([entityId, componentId]);
        if (handed.has(key)) continue;
        handed.add(key);
        handTo(next, entityId, componentId);
      }
      next.reconcile();
    },
  };
  return service;
}

/** Whether `path` is `prefix` or lies under it. */
function within(path: readonly string[], prefix: readonly string[]): boolean {
  return prefix.length <= path.length && prefix.every((key, i) => path[i] === key);
}
