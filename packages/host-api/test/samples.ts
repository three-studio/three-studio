import {
  ASSET_MANIFEST_VERSION,
  LAUNCH_SNAPSHOT_VERSION,
  PROJECT_FORMAT_VERSION,
  createMaterial,
  fixedId,
  type AssetEntry,
  type DeviceServerStatus,
  type OpenProject,
  type ProjectContents,
  type ProjectFile,
} from '@three-studio/core';
import { DEVICE_CHANNELS, SCRIPT_CHANNELS, type Call, type Calls, type Channel, type HostCalls, type SceneChange } from '../src/index';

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
  settings: {},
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

export const status: DeviceServerStatus = {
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
    open: { args: [SCENE], reply: opened },
    focusScene: { args: [SCENE], reply: false },
    switchScene: { args: [SCENE], reply: true },
    openSceneWindow: { args: [SCENE], reply: nothing },
    launch: { args: ['/projects/Samples'], reply: nothing },
    browseForProject: { args: [], reply: '/projects/Samples' },
    saveScene: { args: ['scenes/Main.scene.json', '{}'], reply: nothing },
    readScene: { args: ['scenes/Main.scene.json'], reply: '{}' },
    createScene: { args: ['Boss', null], reply: change },
    duplicateScene: { args: [SCENE, 'Copy'], reply: change },
    renameScene: { args: [SCENE, 'Renamed'], reply: change },
    deleteScene: { args: [SCENE], reply: contents },
    setStartScene: { args: [SCENE], reply: contents },
    forget: { args: ['/projects/Samples'], reply: nothing },
    setSettings: { args: [{ 'scenes.loading': SCENE }], reply: project },
  },
  assets: {
    list: {
      args: [],
      reply: {
        number: 1,
        manifest: { version: ASSET_MANIFEST_VERSION, assets: [asset], folders: ['textures'], refused: [] },
        documents: { material: { [ASSET]: '{}' }, prefab: {} },
      },
    },
    openImport: { args: [['/in/a.png'], 'textures'], reply: staged },
    browseAndOpenImport: { args: [''], reply: staged },
    commitImport: {
      args: ['s', [{ fileId: 'f', folder: 'textures', fileName: 'a.png', settings: asset.settings }]],
      reply: { number: 2, imported: [ASSET], duplicates: [], unsupported: [] },
    },
    cancelImport: { args: ['s'], reply: nothing },
    remove: { args: ['assets/a.png'], reply: 3 },
    move: { args: ['assets/a.png', 'textures'], reply: 4 },
    createFolder: { args: ['textures/new'], reply: { number: 5, folder: 'textures/new' } },
    renameFolder: { args: ['textures', 'images'], reply: { number: 6, folder: 'images' } },
    removeFolder: { args: ['textures'], reply: 7 },
    setSettings: { args: ['assets/a.png', asset.settings], reply: 8 },
    createDocument: { args: ['prefab', 'Crate', '{}', ASSET], reply: 9 },
    saveDocument: { args: ['material', 'assets/materials/Brick.material.json', '{}'], reply: 10 },
    revealInFileManager: { args: ['assets/a.png'], reply: nothing },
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
    loadLayouts: { args: [], reply: { working: { grid: {} }, templates: [] } },
    saveLayouts: { args: [{ working: null, templates: [] }], reply: nothing },
  },
  settings: {
    application: { args: [], reply: { 'editor.snap.move': 0.25 } },
    setApplication: { args: [{ 'editor.snap.move': 0.5 }], reply: {} },
  },
};

/** A channel, with one call of it. */
export type Visit = <A extends readonly unknown[], R>(channel: Channel<A, R>, sample: Call<A, R>) => void;

/** One call of each contributed channel. Written out, since no table of the kernel's types them: a test holds that none is left out. */
export function eachContributed(visit: Visit): void {
  visit(SCRIPT_CHANNELS.build, { args: [], reply: { code: 'export {}', errors: [], warnings: ['w'], scriptCount: 1 } });
  visit(SCRIPT_CHANNELS.create, { args: ['Player'], reply: 'assets/scripts/Player.ts' });
  visit(SCRIPT_CHANNELS.writeTypings, { args: ['declare module "x" {}'], reply: nothing });
  visit(DEVICE_CHANNELS.status, { args: [], reply: status });
  visit(DEVICE_CHANNELS.start, { args: [], reply: { ...status, state: 'running' } });
  visit(DEVICE_CHANNELS.stop, { args: [], reply: status });
  visit(DEVICE_CHANNELS.launch, {
    args: [
      {
        version: LAUNCH_SNAPSHOT_VERSION,
        entry: { id: SCENE, name: 'Main', sceneJson: '{}' },
        materials: { [ASSET]: createMaterial() },
        physicsMaterials: {},
        prefabs: {},
        settings: { 'rendering.shadows': false },
      },
    ],
    reply: null,
  });
  visit(DEVICE_CHANNELS.reclaimPort, { args: [], reply: status });
  visit(DEVICE_CHANNELS.regenerateToken, { args: [], reply: status });
  visit(DEVICE_CHANNELS.restart, { args: ['abc12345'], reply: status });
  visit(DEVICE_CHANNELS.screenshot, { args: ['abc12345'], reply: { path: '/shots/a.png', width: 1, height: 1, bytes: 1 } });
  visit(DEVICE_CHANNELS.revealScreenshot, { args: ['/shots/a.png'], reply: nothing });
}
