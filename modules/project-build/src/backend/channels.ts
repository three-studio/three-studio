import { join } from 'node:path';
import { BUILD_LAYOUT } from '@three-studio/core';
import { serveChannel, type ServedChannel } from '@three-studio/project';
import { BUILD_CHANNELS, BUILD_EVENTS } from '@three-studio/project-build/host-api';
import { buildGame, buildProfileOf } from './buildGame';
import { readOutputFolders, rememberOutputFolder } from './outputFolders';

/**
 * The build's channels, answered. The one thing a window says here is a
 * profile's id, which only names an entry: a folder is the picker's answer,
 * never a path the window sent.
 */
export const buildChannels: readonly ServedChannel[] = [
  serveChannel(BUILD_CHANNELS.run, async ({ host, window }) => {
    const project = host.project();
    const profile = await buildProfileOf(host.registries, project, null);
    // This computer's, by profile. None is the ordinary state of a new
    // profile, and of a project just opened on another computer, so the
    // message names the panel where one is chosen.
    const folder = (await readOutputFolders(host.appData, project.path))[profile.id];
    if (folder === undefined) throw new Error(`"${profile.name}" has no output folder. Choose one in File ▸ Build….`);
    return buildGame(host, project, profile, folder, (progress) => window.tell(BUILD_EVENTS.progress, progress));
  }),
  serveChannel(BUILD_CHANNELS.chooseFolder, async ({ host, window }, profileId) => {
    const { path } = host.project();
    const remembered = (await readOutputFolders(host.appData, path))[profileId] ?? null;
    const chosen = await window.pickFolder({ title: 'Build output folder', defaultPath: remembered, action: 'Choose' });
    if (chosen !== null && chosen !== remembered) await rememberOutputFolder(host.appData, path, profileId, chosen);
    return chosen;
  }),
  serveChannel(BUILD_CHANNELS.folders, ({ host }) => readOutputFolders(host.appData, host.project().path)),
  serveChannel(BUILD_CHANNELS.reveal, async ({ host }, profileId) => {
    const folder = (await readOutputFolders(host.appData, host.project().path))[profileId];
    if (folder === undefined) throw new Error(`No output folder is chosen for the profile "${profileId}".`);
    host.showInFileManager(join(folder, BUILD_LAYOUT.page));
  }),
];
