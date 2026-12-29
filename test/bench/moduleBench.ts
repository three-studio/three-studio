import {
  createComponent,
  createEntity,
  type AssetId,
  type ComponentDoc,
  type ComponentOfType,
  type CoreRegistries,
  type EntityTemplate,
} from '@three-studio/core';
import type { World, WorldOptions } from '@three-studio/runtime';

/*
 * How a module is measured alone: the kernel, the module and those it declares,
 * on one base scene. What it costs is the difference with that scene, read in
 * Node by `test/moduleCosts.test.ts`, which `npm test` runs, and in the app by
 * the performance harness.
 */

/** What a module brings to be measured alone: `modules/<id>/test/bench.ts` exports one as `bench`. */
export interface ModuleBench {
  /** One entity of its own. `count` of them are its scene at work, and what a reading spawns and destroys. */
  unit(index: number): EntityTemplate;
  readonly count: { readonly node: number; readonly app: number };
  /** Frames before a reading: a body lands, a clip is read. */
  readonly settleFrames: number;
  /** Bytes a frame it may allocate at work in Node, the kernel's aside. */
  readonly bytesPerFrame: number;
  /** What its entities need around them, beside the base scene's box, sun and camera: a floor. */
  around?(): readonly EntityTemplate[];
  /** What its entities name, written under `assets/` for the app: a clip, a script. */
  files?(): readonly BenchFile[];
  /** What Node lacks: an audio output, files a page would fetch, the classes a project compiles. */
  inNode?(): NodeHalf;
  /** What its library still holds outside JS for a world: bodies, colliders, controllers. */
  held?(world: World): number;
}

/** A file of the project a bench is measured in, under the id its entities name it by. */
export interface BenchFile {
  readonly assetId: AssetId;
  /** Its path under `assets/`. */
  readonly path: string;
  readonly contents: string | Uint8Array;
}

/** What stands in, in Node, for what a page or a build gives a world. */
export interface NodeHalf {
  readonly options: Partial<Pick<WorldOptions, 'assets' | 'bundles'>>;
  /** Gives the page back what it was lent. */
  dispose?(): void;
}

/**
 * A component of this type at its defaults, made by its id through the
 * registries: what the scenes measured are of is the measures' to say, whichever
 * module each type belongs to.
 */
export function componentOf<T extends ComponentDoc['type']>(registries: CoreRegistries, type: T): ComponentOfType<T> {
  const component = createComponent(registries, type);
  if (!isOfType(component, type)) throw new Error(`the ${type} type makes no ${type}`);
  return component;
}

function isOfType<T extends ComponentDoc['type']>(component: ComponentDoc, type: T): component is ComponentOfType<T> {
  return component.type === type;
}

/** The scene every module is measured on: a box, a shadowed sun, and a camera over the grid the units stand on. */
export function baseScene(registries: CoreRegistries): EntityTemplate[] {
  const box = createEntity('Box', [componentOf(registries, 'mesh')]);
  box.entity.transform.position = [0, 0.5, 0];

  const sun = createEntity('Directional Light', [
    { ...componentOf(registries, 'light'), kind: 'directional', intensity: 2, castShadow: true },
  ]);
  sun.entity.transform.position = [8, 12, 6];
  sun.entity.transform.rotation = [(-50 * Math.PI) / 180, (-30 * Math.PI) / 180, 0];

  const camera = createEntity('Camera', [{ ...componentOf(registries, 'camera'), isMain: true }]);
  camera.entity.transform.position = [0, 25, 30];
  camera.entity.transform.rotation = [-0.6, 0, 0];
  return [box, sun, camera];
}

/** Units to a row of the grid. */
const COLUMNS = 60;

/**
 * The unit in its place on a grid of `spacing` metres, the first one before the
 * camera: a row fills to both sides, then the next one goes behind.
 */
export function onGrid(unit: EntityTemplate, index: number, spacing: number, height = 0): EntityTemplate {
  const column = index % COLUMNS;
  const x = Math.ceil(column / 2) * (column % 2 === 0 ? 1 : -1);
  unit.entity.transform.position = [x * spacing, height, -Math.floor(index / COLUMNS) * spacing];
  return unit;
}
