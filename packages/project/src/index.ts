/*
 * The open project, and what the desktop app cannot take from it: helpers that
 * hold nothing of a project's state, for the files the app keeps of its own and
 * for what its device server sends a phone.
 */
export { ProjectError } from './projectFile';
export { createProject, openProject, type Project } from './project';
export type { ProjectHost } from './host';

// Files written whole, and paths that stay inside the folder they are named in.
export { atomicWrite } from './atomicWrite';
export { MissingFileError, PathEscapeError, isNotFound, resolveInside } from './paths';

// What the device server serves a launch from.
export { companionsOf } from './assets/assetScan';
export { escapeAttribute, insertIntoHead } from './build/html';
export { findDeviceClient, findTemplate } from './build/prebuilt';
export type { Launch } from './launch/launch';
export { launchAssetPath } from './launch/launchManifest';

// Named by the app before anything loads esbuild: packaged, its binary is outside the archive.
export { esbuildBinaryPath } from './scripts/scripts';
