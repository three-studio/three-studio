export { atomicWrite } from './atomicWrite';
export { MissingFileError, PathEscapeError, isNotFound, resolveInside } from './paths';
export type { ProjectHost } from './host';
export { createProject, openProject, type Project } from './project';
export { ProjectError, projectSettings, readProject } from './projectFile';
export { discoverScenes } from './sceneScan';

/*
 * What the desktop main still calls on a project's path rather than on the open
 * project: the launch on a device, and what the device server serves it from.
 */
export { companionsOf } from './assets/assetScan';
export { escapeAttribute, insertIntoHead } from './build/html';
export { findDeviceClient, findTemplate } from './build/prebuilt';
export { prepareLaunch, type Launch } from './launch/launch';
export { launchAssetPath } from './launch/launchManifest';
export { esbuildBinaryPath } from './scripts/scripts';
