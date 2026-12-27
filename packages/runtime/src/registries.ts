import {
  Registry,
  combineDisposables,
  createCoreRegistries,
  type AssetKindId,
  type ComponentTypeId,
  type CoreRegistries,
  type Disposable,
  type DrawingId,
  type ScriptMembersId,
  type SubsystemId,
} from '@three-studio/core';
import type { AssetLoader } from './assets/assetLoader';
import type { BundleLoaderDefinition } from './assets/bundleLoader';
import { imageLoader } from './assets/imageLoader';
import { inputSubsystem } from './input/inputSubsystem';
import type { BehaviourDefinition } from './behaviour/Behaviour';
import { behaviourSubsystem } from './behaviour/behaviours';
import { cameraSystem } from './components/camera';
import { lightSystem } from './components/light';
import { meshSystem } from './components/mesh';
import { modelSystem } from './components/model';
import { waterSystem } from './components/water';
import type { DrawingDefinition } from './drawings';
import { environment } from './EnvironmentBinder';
import { batches } from './MeshBatcher';
import type { ScriptMembersDefinition } from './scripting/members';
import { scriptsSubsystem } from './scripting/ScriptWorld';
import { materials } from './SharedMaterials';
import type { SystemDefinition } from './systems/ComponentSystem';
import type { SubsystemDefinition } from './world/World';

/**
 * What the runtime runs a scene with: the core's component types, how the files
 * of an asset kind load, and the one file some kinds ship as, the system that
 * draws each type that has something to show, what draws beside them, the
 * behaviour of each type that acts, the subsystems that simulate in Play, and
 * what each feature gives scripts.
 *
 * Made by a composition root and handed to the world, which builds from it
 * whatever it runs. Nothing registers by being imported: a module the root does
 * not activate is a module the game does not have.
 */
export interface RuntimeRegistries extends CoreRegistries {
  /** By the kind each reads. Models are the asset cache's own to open. */
  readonly assetLoaders: Registry<AssetKindId, AssetLoader<unknown>>;
  /** By the kind whose one file each loads. */
  readonly bundleLoaders: Registry<AssetKindId, BundleLoaderDefinition>;
  readonly systems: Registry<ComponentTypeId, SystemDefinition>;
  readonly drawings: Registry<DrawingId, DrawingDefinition>;
  readonly behaviours: Registry<ComponentTypeId, BehaviourDefinition>;
  readonly subsystems: Registry<SubsystemId, SubsystemDefinition>;
  readonly scriptMembers: Registry<ScriptMembersId, ScriptMembersDefinition>;
}

/*
 * The kernel's own systems, in the order the slices were imported in. It has no
 * behaviour: what acts in a game is a module's.
 */
const SYSTEMS: readonly SystemDefinition[] = [
  meshSystem,
  modelSystem,
  lightSystem,
  cameraSystem,
  waterSystem,
];

/** How the files of the kernel's kinds load. Models are the cache's own to open. */
const ASSET_LOADERS: readonly AssetLoader<unknown>[] = [imageLoader];

/** What the kernel draws beside its systems, each at the rank it declares. */
const DRAWINGS: readonly DrawingDefinition[] = [materials, environment, batches];

/**
 * The kernel's subsystems, each at the rank it declares. The scripts' and the
 * behaviours' are made here, handed the registries' tables of what they run,
 * so that the world names neither.
 */
function kernelSubsystems(registries: RuntimeRegistries): readonly SubsystemDefinition[] {
  return [
    inputSubsystem,
    scriptsSubsystem(registries.scriptMembers),
    behaviourSubsystem(registries.behaviours),
  ];
}

/**
 * The runtime's registries, the core's among them, all empty. A root fills them
 * by activating each layer: `activateCore`, then `activateRuntime`.
 */
export function createRuntimeRegistries(): RuntimeRegistries {
  return {
    ...createCoreRegistries(),
    assetLoaders: new Registry('asset loader'),
    bundleLoaders: new Registry('bundle loader'),
    systems: new Registry('system'),
    drawings: new Registry('drawing', ({ order }) => order),
    behaviours: new Registry('behaviour', ({ order }) => order),
    subsystems: new Registry('subsystem', ({ order }) => order),
    scriptMembers: new Registry('script contribution'),
  };
}

/**
 * Registers the kernel's asset loaders, systems, drawings and subsystems.
 * Disposing takes them out again. It has nothing to give scripts beyond the
 * façade.
 */
export function activateRuntime(registries: RuntimeRegistries): Disposable {
  return combineDisposables([
    ...ASSET_LOADERS.map((loader) => registries.assetLoaders.register(loader)),
    ...SYSTEMS.map((system) => registries.systems.register(system)),
    ...DRAWINGS.map((drawing) => registries.drawings.register(drawing)),
    ...kernelSubsystems(registries).map((subsystem) => registries.subsystems.register(subsystem)),
  ]);
}
