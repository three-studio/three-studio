import type { Feature } from '../feature';
import { audio } from './audio';
import { base } from './base';
import { devices } from './devices';
import { environment } from './environment';
import { physics } from './physics';
import { playerController } from './player-controller';
import { projectBuild } from './project-build';
import { render3d } from './render3d';
import { scripting } from './scripting';
import { water } from './water';

/** The kernel's features: each leaves this list, its file with it, the day it becomes a module. */
export const FEATURES: readonly Feature[] = [
  base,
  audio,
  physics,
  playerController,
  scripting,
  render3d,
  environment,
  water,
  devices,
  projectBuild,
];
