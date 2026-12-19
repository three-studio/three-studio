import {
  ASSET_MANIFEST_VERSION,
  LAUNCH_SNAPSHOT_VERSION,
  LAYOUT_PREFERENCES_VERSION,
  PROJECT_FORMAT_VERSION,
  SHORTCUT_PREFERENCES_VERSION,
  createBuildProfiles,
  createDeviceLaunchOptions,
  createMaterial,
  createPhysicsMaterial,
  createPhysicsSettings,
  createRenderingSettings,
  fixedId,
  type AssetEntry,
  type DeviceServerStatus,
  type OpenProject,
  type ProjectContents,
  type ProjectFile,
} from '@three-studio/core';
import type { Call, Calls, HostCalls, SceneChange } from '../src/index';

/*
 * One call of each channel, its arguments and its reply, as the window and the
 * host exchange them. Typed by the call tables — a sample is a `Call` —, so a
 * call added without a sample here does not compile.
 */

const SCENE = fixedId('scene', 'main');
const ASSET = fixedId('asset', 'brick');

const project: ProjectFile = {
  version: PROJECT_FORMAT_VERSION,
  name: 'Samples',
  engineVersion: '0.6.0',
  startScene: SCENE,
  settings: {
    loadingScene: null,
    rendering: createRenderingSettings(),
    physics: createPhysicsSettings(),
    build: createBuildProfiles('Samples'),
  },
};

const contents: ProjectContents = {
  project,
  scenes: [{ id: SCENE, name: 'Main', path: 'scenes/Main.scene.json', shadowedBy: null }],
  refusedScenes: [],
};

const opened: OpenProject = {
  ...contents,
  summary: { name: 'Samples', path: '/projects/Samples', lastOpenedAt: 1 },
  scenePath: 'scenes/Main.scene.json',
  sceneId: SCENE,
  sceneJson: '{}',
};

const change: SceneChange = { ...contents, scene: { id: SCENE, name: 'Main', path: 'scenes/Main.scene.json', shadowedBy: null } };

const asset: AssetEntry = {
  id: ASSET,
  name: 'brick',
  kind: 'texture',
  path: 'assets/textures/brick.png',
  folder: 'textures',
  sizeBytes: 10,
  modifiedAt: 1,
  importedAt: 1,
  hash: 'h',
  settings: {
    kind: 'texture',
    colorSpace: 'srgb',
    wrap: 'repeat',
    flipY: true,
    encoding: 'sdr',
    generateMipmaps: true,
    anisotropy: 4,
    maxSize: 2048,
  },
  importedPath: null,
};

const staged = { sessionId: 's', files: [], folder: '' };
const moved = { moved: [], removed: ['assets/a.png'], addedFolders: [], removedFolders: [] };

const status: DeviceServerStatus = {
  state: 'stopped',
  transport: 'http',
  port: 7700,
  requestedPort: 7700,
  portHolder: null,
  urls: [],
  selectedUrl: null,
  launch: null,
  reachedFromNetwork: false,
  address: null,
  liveReload: false,
  launchOptions: createDeviceLaunchOptions(),
  devices: [],
  certificate: null,
};

const nothing = undefined;

/**
 * A table's samples, through a mapped type as its channels are, so that a
 * member's sample is read by the same generic key as its channel.
 */
export type SamplesOf<C extends Calls> = { readonly [M in keyof C]: Call<C[M]['args'], C[M]['reply']> };

export const samples: { readonly [G in keyof HostCalls]: SamplesOf<HostCalls[G]> } = {
  project: {
    listRecent: { args: [], reply: [opened.summary] },
    pickDirectory: { args: [], reply: null },
    create: { args: [{ name: 'Samples', directory: '/projects' }], reply: opened },
    open: { args: ['/projects/Samples', SCENE], reply: opened },
    focusScene: { args: [SCENE], reply: false },
    switchScene: { args: [SCENE], reply: true },
    openSceneWindow: { args: [SCENE], reply: nothing },
    browseAndOpen: { args: [], reply: null },
    launch: { args: ['/projects/Samples'], reply: nothing },
    browseForProject: { args: [], reply: '/projects/Samples' },
    saveScene: { args: [{ projectPath: '/projects/Samples', scenePath: 'scenes/Main.scene.json', contents: '{}' }], reply: nothing },
    readScene: { args: ['scenes/Main.scene.json'], reply: '{}' },
    createScene: { args: ['Boss', null], reply: change },
    duplicateScene: { args: [SCENE, 'Copy'], reply: change },
    renameScene: { args: [SCENE, 'Renamed'], reply: change },
    deleteScene: { args: [SCENE], reply: contents },
    setStartScene: { args: [SCENE], reply: contents },
    forget: { args: ['/projects/Samples'], reply: nothing },
    close: { args: [], reply: nothing },
    updateSettings: { args: [{ loadingScene: SCENE }], reply: project },
  },
  assets: {
    list: { args: [], reply: { version: ASSET_MANIFEST_VERSION, assets: [asset], folders: ['textures'] } },
    openImport: { args: [['/in/a.png'], 'textures'], reply: staged },
    browseAndOpenImport: { args: [''], reply: staged },
    commitImport: {
      args: ['s', [{ fileId: 'f', folder: 'textures', fileName: 'a.png', settings: asset.settings }]],
      reply: { imported: [asset], duplicates: [], unsupported: [] },
    },
    cancelImport: { args: ['s'], reply: nothing },
    remove: { args: ['assets/a.png'], reply: moved },
    move: { args: ['assets/a.png', 'textures'], reply: moved },
    createFolder: { args: ['textures/new'], reply: moved },
    renameFolder: { args: ['textures', 'images'], reply: moved },
    removeFolder: { args: ['textures'], reply: moved },
    updateSettings: { args: ['assets/textures/brick.png', asset.settings], reply: nothing },
    readMaterials: { args: [], reply: { [ASSET]: createMaterial() } },
    createMaterial: { args: ['Brick', createMaterial()], reply: ASSET },
    readPrefabs: { args: [], reply: { [ASSET]: '{}' } },
    createPrefab: { args: ['Crate', '{}', ASSET], reply: ASSET },
    saveMaterial: { args: ['assets/materials/Brick.material.json', createMaterial()], reply: nothing },
    savePrefab: { args: ['assets/prefabs/Crate.prefab.json', '{}', ASSET], reply: nothing },
    readPhysicsMaterials: { args: [], reply: { [ASSET]: createPhysicsMaterial() } },
    createPhysicsMaterial: { args: ['Ice', createPhysicsMaterial()], reply: ASSET },
    savePhysicsMaterial: { args: ['assets/physics-materials/Ice.physics-material.json', createPhysicsMaterial()], reply: nothing },
    revealInFileManager: { args: ['assets/a.png'], reply: nothing },
  },
  scripts: {
    build: { args: [], reply: { code: 'export {}', errors: [], warnings: ['w'], scriptCount: 1 } },
    create: { args: ['Player'], reply: 'assets/scripts/Player.ts' },
    writeTypings: { args: ['declare module "x" {}'], reply: nothing },
  },
  build: {
    export: {
      args: [],
      reply: {
        outputDir: '/out',
        sceneCount: 1,
        assetCount: 1,
        scriptCount: 0,
        size: {
          total: 10,
          player: 4,
          scenes: 2,
          scripts: 0,
          assets: { model: 0, texture: 4, material: 0, physicsMaterial: 0, prefab: 0, shader: 0, audio: 0, script: 0 },
        },
        warnings: [],
      },
    },
    chooseOutputDir: { args: ['web'], reply: '/out' },
    outputDirs: { args: [], reply: { web: '/out' } },
    revealOutput: { args: ['/out'], reply: nothing },
  },
  preferences: {
    loadLayouts: { args: [], reply: { version: LAYOUT_PREFERENCES_VERSION, working: { grid: {} }, templates: [] } },
    saveLayouts: { args: [{ version: LAYOUT_PREFERENCES_VERSION, working: null, templates: [] }], reply: nothing },
    loadShortcuts: { args: [], reply: { version: SHORTCUT_PREFERENCES_VERSION, bindings: { 'edit.undo': 'Mod+Z' } } },
    saveShortcuts: { args: [{ version: SHORTCUT_PREFERENCES_VERSION, bindings: { 'edit.redo': null } }], reply: nothing },
  },
  devices: {
    status: { args: [], reply: status },
    start: { args: [], reply: { ...status, state: 'running' } },
    stop: { args: [], reply: status },
    launch: {
      args: [
        {
          version: LAUNCH_SNAPSHOT_VERSION,
          entry: { id: SCENE, name: 'Main', sceneJson: '{}' },
          materials: { [ASSET]: createMaterial() },
          physicsMaterials: {},
          prefabs: {},
          rendering: createRenderingSettings(),
          physics: createPhysicsSettings(),
          loadingScene: null,
        },
      ],
      reply: null,
    },
    saveSettings: { args: [{ port: 7710, launchOptions: { stats: true } }], reply: status },
    reclaimPort: { args: [], reply: status },
    regenerateToken: { args: [], reply: status },
    restart: { args: ['abc12345'], reply: status },
    screenshot: { args: ['abc12345'], reply: { path: '/shots/a.png', width: 1, height: 1, bytes: 1 } },
    revealScreenshot: { args: ['/shots/a.png'], reply: nothing },
  },
};
