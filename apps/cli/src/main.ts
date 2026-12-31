#!/usr/bin/env node
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as audioBackend from '@three-studio/audio/backend';
import * as audioCore from '@three-studio/audio/core';
import { activateCore } from '@three-studio/core';
import * as environmentCore from '@three-studio/environment/core';
import * as particlesCore from '@three-studio/particles/core';
import * as physicsCore from '@three-studio/physics/core';
import * as playerControllerCore from '@three-studio/player-controller/core';
import { activateBackend, createBackendRegistries } from '@three-studio/project';
import * as projectBuildBackend from '@three-studio/project-build/backend';
import * as projectBuildCore from '@three-studio/project-build/core';
import * as render3dBackend from '@three-studio/render3d/backend';
import * as render3dCore from '@three-studio/render3d/core';
import * as scriptingBackend from '@three-studio/scripting/backend';
import * as scriptingCore from '@three-studio/scripting/core';
import * as waterCore from '@three-studio/water/core';
import { run } from './run';

/*
 * The command line's composition root: a project opened, read and exported as
 * the desktop app does it, in Node, with no Electron and no window.
 *
 * With no window it has nobody to answer: it serves no channel, and makes none
 * of what a channel's handler works with.
 */
const registries = createBackendRegistries();
activateCore(registries);
// The modules' core parts too: what a component of theirs holds, and which
// assets it names, is theirs to say.
audioCore.activate(registries);
particlesCore.activate(registries);
projectBuildCore.activate(registries);
render3dCore.activate(registries);
environmentCore.activate(registries);
physicsCore.activate(registries);
playerControllerCore.activate(registries);
scriptingCore.activate(registries);
waterCore.activate(registries);
activateBackend(registries);
audioBackend.activate(registries);
projectBuildBackend.activate(registries);
render3dBackend.activate(registries);
scriptingBackend.activate(registries);

// Set, not forced: Node leaves once what was printed has been written, into a
// pipe too, where `process.exit` would cut a report short.
process.exitCode = await run(process.argv.slice(2), {
  registries,
  // The player is packed beside this file, once bundled.
  builder: projectBuildBackend.gameBuilder({ registries, playerRoots: [dirname(fileURLToPath(import.meta.url))] }),
  print: (text) => void process.stdout.write(`${text}\n`),
  say: (text) => void process.stderr.write(`${text}\n`),
});
