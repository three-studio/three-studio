import { serveChannel, type ServedChannel } from '@three-studio/project';
import { scriptKind } from '@three-studio/scripting/core';
import { SCRIPT_CHANNELS } from '@three-studio/scripting/host-api';
import { compileScripts } from './compiler';
import { writeScriptTsconfig, writeScriptTypings } from './config';
import { createScript } from './template';

/** What a window asks of the open project's scripts, each answered from its files. */
export const scriptChannels: readonly ServedChannel[] = [
  serveChannel(SCRIPT_CHANNELS.build, async ({ host }) => {
    const project = host.project();
    return compileScripts(project.path, await project.assetsOf(scriptKind.id), 'play');
  }),
  serveChannel(SCRIPT_CHANNELS.create, ({ host }, name, folder) => createScript(host.project(), name, folder)),
  // Text, checked by its channel, and written to one file of the open project:
  // what the window generated, or whatever a script made up. With the config
  // that reads it, which an editor opened beside this one looks for first.
  serveChannel(SCRIPT_CHANNELS.writeTypings, async ({ host }, text) => {
    const { path } = host.project();
    await writeScriptTsconfig(path);
    await writeScriptTypings(path, text);
  }),
];
