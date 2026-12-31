/*
 * The open project, and what the desktop app cannot take from it: helpers that
 * hold nothing of a project's state, for the files the app keeps of its own and
 * for whoever delivers a game.
 */
export { ProjectError } from './projectFile';
export { createProject, openProject, type Project } from './project';
export type { ProjectHost } from './host';

// What the app's features register on the project's side, and what their handlers work with.
export { activateBackend, createBackendRegistries, type BackendRegistries } from './backend/registries';
export { serveChannel, type ServedChannel } from './backend/channel';
export type { AskingWindow, BackendCall, BackendHost } from './backend/host';
export type { AppData, AppDataFile } from './backend/appData';
export { BundleRefused, type AssetKindBackend, type CopySource, type KindBundle, type ProjectRegistries } from './kinds/kindBackend';

// What a kind's part makes an image smaller with, so that sharp stays one package's to load.
export { imageFormatOf, processTexture } from './images/textureProcessing';

// Files written whole, and paths that stay inside the folder they are named in.
export { atomicWrite } from './atomicWrite';
export { MissingFileError, PathEscapeError, isNotFound, resolveInside } from './paths';

// What a command line builds a game with, and whether a folder still holds the build written there.
export { gameBuilder } from './build/builder';
export { verifyBuild, type BuildVerification } from './build/buildFiles';

// What a game holds, and what whoever delivers one works with: the player, what a module built, a page to add a tag to.
export type { GameAsset, GameBundle, GameContent, GameContents, GamePlaces, GameScene, GameSource, SideFile } from './game/contents';
export type { GameChoice, SavedGame, SavedScene } from './game/fromFiles';
export type { PlayerModule } from './game/playerModule';
export { insertIntoHead } from './game/insertIntoHead';
export { findPlayer, findPrebuilt, type Prebuilt } from './game/prebuilt';
