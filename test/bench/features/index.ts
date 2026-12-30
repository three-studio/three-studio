import type { Feature } from '../feature';
import { base } from './base';
import { devices } from './devices';
import { projectBuild } from './project-build';

/** The kernel's features: each leaves this list, its file with it, the day it becomes a module. */
export const FEATURES: readonly Feature[] = [
  base,
  devices,
  projectBuild,
];
