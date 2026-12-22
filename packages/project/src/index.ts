export { atomicWrite } from './atomicWrite';
export { MissingFileError, PathEscapeError, isNotFound, resolveInside } from './paths';
export { createProject, openProject, type Project } from './project';
export { ProjectError, projectSettings, readProject } from './projectFile';
export { discoverScenes } from './sceneScan';

/*
 * What the desktop main still calls on a project's path rather than on the open
 * project: the scripts, the export and the launch on a device. Each line goes the
 * day `Project` answers for it.
 */
export { companionsOf } from './assets/assetScan';
export { exportBuild, requireBuildProfile } from './build/exportBuild';
export { escapeAttribute, insertIntoHead } from './build/html';
export { findDeviceClient, findTemplate } from './build/prebuilt';
export { prepareLaunch, type Launch } from './launch/launch';
export { launchAssetPath } from './launch/launchManifest';
export { buildScripts, createScript, esbuildBinaryPath, writeScriptTypings } from './scripts/scripts';
