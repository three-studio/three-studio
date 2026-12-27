import type { StarterId } from '../ids';
import type { EntityTemplate } from './entity';

/**
 * What a core part has a brand new project open with.
 *
 * A first scene is made of things of some types — a ground to stand on, a light
 * to see it by —, and only the part that has a type knows what of it is worth
 * starting from: what makes the scene names none.
 */
export interface StarterDefinition {
  readonly id: StarterId;
  /** Where its entities stand among the other starters' in the Hierarchy, smallest first. */
  readonly order: number;
  /** Roots of the scene, made afresh at each call: an id names one entity of one project. */
  entities(): readonly EntityTemplate[];
}

/** Defines what a project starts with. Its owner's core part registers it (`CoreRegistries.starters`). */
export function defineStarter(definition: StarterDefinition): StarterDefinition {
  return definition;
}
