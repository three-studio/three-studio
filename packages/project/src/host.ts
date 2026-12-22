import type { AssetDelta } from '@three-studio/core';
import type { ProjectRegistries } from './kinds/kindBackend';

/**
 * What whoever runs a project gives it, once, as it opens: what differs from one
 * host to another, and nothing of what a call says about itself.
 */
export interface ProjectHost {
  /**
   * What the project's files are decoded through — every component type, asset
   * kind and setting the host registered — and the kinds' parts on this side.
   */
  readonly registries: ProjectRegistries;
  /** Where the prebuilt player is looked for, in order: the app's resources, then the workspace build. */
  readonly playerRoots: readonly string[];
  /**
   * Told each change to what the project holds of `assets/`, once and in order,
   * whatever made it: a call, an import, a copy just made, a look at the disk.
   */
  readonly onAssetsChanged: (delta: AssetDelta) => void;
}
