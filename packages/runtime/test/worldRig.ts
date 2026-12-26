import {
  createAssetId,
  noOverrides,
  prefabKind,
  renderingBatching,
  unwrap,
  type AssetId,
  type AssetKind,
  type EntityId,
  type EntityTemplate,
  type PrefabDoc,
  type SettingsValues,
} from '@three-studio/core';
import { Quaternion, Vector3 } from 'three/webgpu';
import { onTestFinished } from 'vitest';
import * as samplesCore from '../../../test/samples/core';
import * as samplesRuntime from '../../../test/samples/runtime';
import { held, sceneWith } from '../../core/test/fixtures';
import { AssetCache } from '../src/assets/AssetCache';
import { NULL_ASSET_RESOLVER } from '../src/assets/AssetResolver';
import type { RuntimeRegistries } from '../src/registries';
import type { ScriptClass } from '../src/scripting/scriptBundle';
import { StudioTime } from '../src/time/StudioTime';
import { World } from '../src/world/World';
import { builtInRegistries } from './registries';

/*
 * A scene document running in the real `World`, under Node: Play, a device and
 * an exported build all run this `World`, so what a test drives here runs in
 * the order a game does. Frames go through `World.frame`, behaviours are built
 * as the world builds them, and warnings land in `world.warnings`. A module's
 * tests run their worlds on it too, on registries of their own.
 */

/**
 * The classes each template runs, by the asset id its component names: what
 * `withScript` gave it, which the rig hands its world as a build's bundle.
 */
const scriptsOf = new WeakMap<EntityTemplate, readonly (readonly [AssetId, ScriptClass])[]>();

export interface Pose {
  readonly position: Vector3;
  readonly quaternion: Quaternion;
}

export interface WorldRig {
  readonly world: World;
  /**
   * Whole frames through `World.frame`: of one fixed step each, or of
   * `1 / framesPerSecond`, as a display of that rate draws them.
   */
  run(seconds: number, framesPerSecond?: number): void;
  /** Holds a key down on the rig's own canvas, as a person typing into the game. */
  press(code: string): void;
  release(code: string): void;
  /** Where the entity is drawn: its object's world pose. */
  drawn(entityId: EntityId): Pose;
}

/** These entities in a running world, disposed when the test finishes. */
export type WorldRigMaker = (entities: readonly EntityTemplate[], settings?: SettingsValues) => Promise<WorldRig>;

/** What a rig's world is handed besides its scene. */
export interface WorldRigOptions {
  /** The project's files, for a test of what loads; none otherwise. */
  readonly assets?: AssetCache;
  /** Batching on, for a test of the batches; off otherwise, see below. */
  readonly batching?: boolean;
  /**
   * Templates a test spawns, or places as a prefab's, once the world runs:
   * their classes are in the world's bundle, as a build compiles every script.
   */
  readonly spawnable?: readonly EntityTemplate[];
  /** What the kinds that ship as one file gave, for a test of what reads one; what runs the templates' classes is there without it. */
  readonly bundles?: ReadonlyMap<AssetKind, unknown>;
  /** What the world's `instantiate` places. */
  readonly prefabs?: ReadonlyMap<AssetId, PrefabDoc>;
  /** The project's documents of other kinds. */
  readonly libraries?: readonly ReturnType<typeof held>[];
}

/** A rig whose world runs on the kernel's systems and behaviours, as a root activates them. */
export const worldRig: WorldRigMaker = worldRigOn(builtInRegistries());

/**
 * Rigs whose worlds run on these registries: a test file that registers a
 * behaviour or a subsystem of its own builds its own registries, so what it adds
 * reaches no other file.
 */
export function worldRigOn(
  registries: RuntimeRegistries,
  { assets, batching = false, spawnable = [], bundles = new Map(), prefabs = new Map(), libraries = [] }: WorldRigOptions = {},
): WorldRigMaker {
  withRunner(registries);
  return async (entities, settings = noOverrides()) => {
    const { canvas, element } = standInCanvas();
    const world = await World.play({
      time: new StudioTime(),
      document: sceneWith(entities),
      registries,
      bundles: new Map([...bundleOf([...entities, ...spawnable]), ...bundles]),
      libraries: new Map([held(prefabKind, prefabs), ...libraries]),
      assets: assets ?? new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
      // Batching off unless asked: a batched mesh is drawn by the batch, and the
      // object a test reads would be one the screen never shows.
      settings: unwrap(settings.set(renderingBatching, batching), 'the rig'),
      element,
      // Heard on the canvas rather than on the window, which every test file
      // shares: two rigs alive in one test cannot hear each other's keys.
      input: { keys: 'element' },
    });
    onTestFinished(() => world.dispose());

    return {
      world,
      run(seconds, framesPerSecond) {
        // The step itself rather than `1 / (1 / step)`, which can come out an ulp
        // short of it: a frame that short runs no tick.
        const delta = framesPerSecond ? 1 / framesPerSecond : world.fixedStep;
        const frames = Math.round(seconds / delta);
        for (let frame = 0; frame < frames; frame++) world.frame(delta);
      },
      press: (code) => void canvas.dispatchEvent(keyEvent('keydown', code)),
      release: (code) => void canvas.dispatchEvent(keyEvent('keyup', code)),
      drawn(entityId) {
        const object = world.binder.getObject(entityId);
        if (!object) throw new Error(`No object is bound to "${entityId}".`);
        object.updateWorldMatrix(true, false);
        const pose = { position: new Vector3(), quaternion: new Quaternion() };
        object.matrixWorld.decompose(pose.position, pose.quaternion, new Vector3());
        return pose;
      },
    };
  };
}

/** A key as `Input` reads one: where it is on the keyboard, and no modifier held. */
export function keyEvent(type: 'keydown' | 'keyup', code: string): Event {
  return Object.assign(new Event(type), {
    code,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
  });
}

/**
 * The game's canvas, as a world is handed it: an event target, all `Input` uses
 * of it. An element as `standInForTheBrowser` says what one is, called first.
 */
export function standInCanvas(): { readonly canvas: EventTarget; readonly element: HTMLElement } {
  const canvas = new BrowserTarget();
  if (typeof HTMLElement === 'undefined' || !(canvas instanceof HTMLElement)) {
    throw new Error('No browser stands in: call `standInForTheBrowser` first.');
  }
  return { canvas, element: canvas };
}

/**
 * What a running world needs of the browser: `Input` listens on `window` and
 * `document`, which event targets stand in for, and on an element, which any
 * of them is here.
 *
 * `performance` too: Rapier times each step with the window's clock once there
 * is a window, and a window without one makes `world.step()` panic with nothing
 * but `unreachable` to say why.
 *
 * Called by each test file in `beforeAll` rather than by this module when it is
 * imported, so a reader of the test sees where `window` comes from.
 */
export function standInForTheBrowser(): void {
  Object.assign(globalThis, {
    window: Object.assign(new BrowserTarget(), { performance }),
    document: new BrowserTarget(),
    HTMLElement: BrowserTarget,
  });
}

/**
 * An event target that lets a listener go as a browser's does. Node's reads
 * `capture` in an object alone when it removes one: removed with `true`, as the
 * touch sticks' are, a listener stayed, and the player it held with it.
 */
class BrowserTarget extends EventTarget {
  override removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void {
    super.removeEventListener(type, listener, typeof options === 'boolean' ? { capture: options } : options);
  }
}

/** Taken back down: a global left behind is one this file wrote for another file to find. */
export function takeTheBrowserBack(): void {
  for (const name of ['window', 'document', 'HTMLElement']) Reflect.deleteProperty(globalThis, name);
}

/**
 * The template, running a class written on the scripts' façade, `values` given
 * to its fields by name.
 *
 * As a program of the samples' (`test/samples/`), and no script: what makes a
 * project's own files run is a module's. Under an asset id of its own, which the
 * rig's world is handed with the class in its bundle, as a compiled bundle pairs
 * each script with its id.
 */
export function withScript(
  template: EntityTemplate,
  type: ScriptClass,
  values: Record<string, samplesCore.ProgramValue> = {},
): EntityTemplate {
  const programId = createAssetId();
  scriptsOf.set(template, [...(scriptsOf.get(template) ?? []), [programId, type]]);
  template.components.push({ ...samplesCore.runnerType.create(), programId, values });
  return template;
}

/**
 * These registries, with what runs the classes `withScript` gives an entity in
 * them. A rig sees to its own; a test that makes its world itself asks for it,
 * or its world runs none of them.
 */
export function withRunner(registries: RuntimeRegistries): RuntimeRegistries {
  if (registries.behaviours.get(samplesCore.runnerType.id) === undefined) {
    samplesCore.activateProgram(registries);
    samplesRuntime.activateProgram(registries);
  }
  return registries;
}

/** The classes these templates run, by the id each of their components names. */
export function classesOf(templates: readonly EntityTemplate[]): ReadonlyMap<AssetId, ScriptClass> {
  return new Map(templates.flatMap((template) => scriptsOf.get(template) ?? []));
}

/** What a world is handed to run these classes, as a page loads them from a build's one file. */
export function bundled(classes: ReadonlyMap<AssetId, ScriptClass>): ReadonlyMap<AssetKind, unknown> {
  return new Map([[samplesCore.programKind.id, new samplesRuntime.ProgramBundle(classes)]]);
}

/** What a world is handed to run these templates' classes. */
export function bundleOf(templates: readonly EntityTemplate[]): ReadonlyMap<AssetKind, unknown> {
  return bundled(classesOf(templates));
}
