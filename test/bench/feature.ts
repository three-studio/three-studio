import type { SceneDoc } from '@three-studio/core';
import type { ModuleBench } from './moduleBench';

/**
 * A feature still in the kernel: its bench, which moves with it, and what a
 * module's folder will say by itself.
 */
export interface Feature {
  /** The module's, once it is one. */
  readonly id: string;
  /** The ids the kernel registers for it, whatever the registry: a feature measured without it is refused these. */
  readonly registers: readonly string[];
  /** What weighs: its files and folders, and the packages it alone imports, from the root. */
  readonly sources: readonly string[];
  /** The features it runs on, by id. */
  readonly needs: readonly string[];
  /** Absent for one that puts nothing in a scene. */
  readonly bench?: ModuleBench;
  /** What it makes of a scene's environment, while that is the only place it is set. */
  readonly environment?: Partial<SceneDoc['environment']>;
  readonly faults?: Faults;
}

/**
 * What is wrong with a feature as it stands, under the check that sees it, with
 * the feature that puts it right. The test expects the check to fail while the
 * fault is written here, and says so the day it no longer does.
 */
export interface Faults {
  readonly atRest?: string;
  readonly givenBack?: string;
  readonly removal?: string;
}
