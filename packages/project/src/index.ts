/*
 * The open project, and what the desktop app cannot take from it: helpers that
 * hold nothing of a project's state, for the files the app keeps of its own and
 * for what its device server sends a phone.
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

// Whether a folder still holds the build an export wrote there.
export { verifyBuild, type BuildVerification } from './build/buildFiles';

// What the device server serves a launch from.
export { companionsOf } from './assets/assetScan';
export { escapeAttribute, insertIntoHead } from './build/html';
export { findDeviceClient, findPlayer } from './build/prebuilt';
export type { Launch } from './launch/launch';
export { launchAssetPath } from './launch/launchManifest';
