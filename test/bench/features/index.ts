import type { Feature } from '../feature';
import { base } from './base';
import { devices } from './devices';
import { environment } from './environment';
import { projectBuild } from './project-build';
import { render3d } from './render3d';

/** The kernel's features: each leaves this list, its file with it, the day it becomes a module. */
export const FEATURES: readonly Feature[] = [
  base,
  render3d,
  environment,
  devices,
  projectBuild,
];
