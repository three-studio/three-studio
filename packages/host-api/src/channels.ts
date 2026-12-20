import {
  checked,
  checks,
  decodeAssetChange,
  decodeAssetImportResult,
  decodeAssetManifest,
  decodeAssetSettings,
  decodeDeviceLogs,
  decodeDeviceScreenshot,
  decodeDeviceServerStatus,
  decodeDeviceSettingsPatch,
  decodeImportPlanItem,
  decodeImportSessionState,
  decodeLaunchSnapshotJson,
  decodeLayoutPreferences,
  decodeMaterial,
  decodeOpenProject,
  decodePhysicsMaterial,
  decodeProjectContents,
  decodeProjectFile,
  decodeProjectSummary,
  decodeSettingsJson,
  decodeShortcutPreferences,
  invalid,
  isDeviceId,
  listDecoder,
  listOf,
  nullable,
  orNull,
  RecordReader,
  recordDecoder,
  type Decoded,
  type Decoder,
  type Diagnostic,
} from '@three-studio/core';
import {
  decodeAppDataNotice,
  decodeExportProgress,
  decodeExportResult,
  decodeSceneChange,
  decodeScriptBuildResult,
  type Calls,
  type HostCalls,
} from './bridge';

/*
 * The wiring, derived from the call tables.
 *
 * Each call crosses on one channel, named once here, with a decoder for its
 * arguments — run by the host before its handler — and one for its reply — run
 * by the window before its caller hears it. TypeScript is gone at run time, so
 * a type on either side promises nothing: whatever runs in a window, a
 * project's own script included, can send any value, and a defect in a handler
 * can answer any value. Each side decodes what it receives, once, where it
 * arrives.
 *
 * The names are not derived from the members — `revealInFileManager` answers on
 * `assets:reveal` — because they are a wire format: renaming a method must not
 * be able to rename a channel by accident.
 */

/** What reads the arguments of a call: the values the window sent, as a fixed tuple. */
export type ArgumentsDecoder<A extends readonly unknown[]> = (values: readonly unknown[]) => Decoded<A>;

/** One call's channel: its name, its arguments' decoder, its reply's. */
export interface Channel<A extends readonly unknown[], R> {
  readonly name: string;
  readonly args: ArgumentsDecoder<A>;
  readonly reply: Decoder<R>;
}

/** A table's channels, one per call, typed by it: a call without a channel does not compile. */
export type ChannelsOf<C extends Calls> = { readonly [M in keyof C]: Channel<C[M]['args'], C[M]['reply']> };

export type Channels = { readonly [G in keyof HostCalls]: ChannelsOf<HostCalls[G]> };

/** A handler for each call: total, so that a call without one does not compile in the host. */
export type HandlersOf<C extends Calls, E> = {
  readonly [M in keyof C]: (event: E, ...args: C[M]['args']) => C[M]['reply'] | Promise<C[M]['reply']>;
};

/**
 * What the host must provide, one function per call. `E` is the host's event —
 * `IpcMainInvokeEvent` at the one call site —, first because a handler often
 * needs to know which window asked, and a parameter so that this package names
 * no Electron type.
 */
export type BridgeHandlers<E> = { readonly [G in keyof HostCalls]: HandlersOf<HostCalls[G], E> };

/** A message that is no call: the host speaking first, or the window telling and not asking. */
export interface HostEvent<T> {
  readonly name: string;
  readonly decode: Decoder<T>;
}

// ---------------------------------------------------------------- the arities

/*
 * Each tuple built as a literal, so that none is asserted; an argument's fault
 * is at its index, written `[1]` so that a refusal reads as the call it
 * refuses. The longest call takes three.
 */

const at = (index: number): readonly [string] => [`[${index}]`];

function arityFaults(values: readonly unknown[], count: number): Diagnostic[] {
  return values.length === count
    ? []
    : [{ code: 'field.invalid', message: `expected ${count} argument${count === 1 ? '' : 's'}, found ${values.length}`, path: [] }];
}

function faultsOf(...decoded: readonly Decoded<unknown>[]): Diagnostic[] {
  return decoded.flatMap((one) => (one.ok ? [] : one.diagnostics));
}

export function noArguments(): ArgumentsDecoder<[]> {
  return (values) => {
    const faults = arityFaults(values, 0);
    return faults.length === 0 ? { ok: true, value: [] } : { ok: false, diagnostics: faults };
  };
}

export function oneArgument<A>(a: Decoder<A>): ArgumentsDecoder<[A]> {
  return (values) => {
    const first = a(values[0], at(0));
    const faults = [...arityFaults(values, 1), ...faultsOf(first)];
    return faults.length === 0 && first.ok ? { ok: true, value: [first.value] } : { ok: false, diagnostics: faults };
  };
}

export function twoArguments<A, B>(a: Decoder<A>, b: Decoder<B>): ArgumentsDecoder<[A, B]> {
  return (values) => {
    const first = a(values[0], at(0));
    const second = b(values[1], at(1));
    const faults = [...arityFaults(values, 2), ...faultsOf(first, second)];
    return faults.length === 0 && first.ok && second.ok
      ? { ok: true, value: [first.value, second.value] }
      : { ok: false, diagnostics: faults };
  };
}

export function threeArguments<A, B, C>(a: Decoder<A>, b: Decoder<B>, c: Decoder<C>): ArgumentsDecoder<[A, B, C]> {
  return (values) => {
    const first = a(values[0], at(0));
    const second = b(values[1], at(1));
    const third = c(values[2], at(2));
    const faults = [...arityFaults(values, 3), ...faultsOf(first, second, third)];
    return faults.length === 0 && first.ok && second.ok && third.ok
      ? { ok: true, value: [first.value, second.value, third.value] }
      : { ok: false, diagnostics: faults };
  };
}

// ---------------------------------------------------------------- the leaves

const text = checked(checks.string);
const textOrNull = checked(nullable(checks.string));
const flag = checked(checks.boolean);
const sceneId = checked(checks.sceneId);
const assetId = checked(checks.assetId);
const texts = checked(listOf(checks.string));

/** A call that answers nothing: what `ipcMain.handle` sends back for `undefined`. */
const nothing: Decoder<void> = (value, path) =>
  value === undefined ? { ok: true, value: undefined } : { ok: false, diagnostics: [invalid(path, 'nothing', value)] };

const projectCreation: Decoder<{ name: string; directory: string }> = (value, path) => {
  const input = new RecordReader(value, path);
  return input.done({ name: input.read('name', checks.string), directory: input.read('directory', checks.string) });
};

const sceneSave: Decoder<{ projectPath: string; scenePath: string; contents: string }> = (value, path) => {
  const input = new RecordReader(value, path);
  return input.done({
    projectPath: input.read('projectPath', checks.string),
    scenePath: input.read('scenePath', checks.string),
    contents: input.read('contents', checks.string),
  });
};

/** A device is named by the id its page made up, of the form the device protocol checks. */
const deviceId = checked({ expected: 'a device id', is: isDeviceId, standIn: '' });

// ---------------------------------------------------------------- the table

/**
 * Every call's channel, once. Annotated rather than `satisfies`, so that a
 * member's channel is read through the mapped type: `CHANNELS[g][m]` and a
 * handler table's `[g][m]` then share one generic key, and `serveChannels`
 * pairs them without an assertion.
 */
export const CHANNELS: Channels = {
  project: {
    listRecent: { name: 'project:listRecent', args: noArguments(), reply: listDecoder(decodeProjectSummary) },
    pickDirectory: { name: 'project:pickDirectory', args: noArguments(), reply: textOrNull },
    create: { name: 'project:create', args: oneArgument(projectCreation), reply: decodeOpenProject },
    open: { name: 'project:open', args: twoArguments(text, checked(nullable(checks.sceneId))), reply: decodeOpenProject },
    focusScene: { name: 'project:focusScene', args: oneArgument(sceneId), reply: flag },
    switchScene: { name: 'project:switchScene', args: oneArgument(sceneId), reply: flag },
    openSceneWindow: { name: 'project:openSceneWindow', args: oneArgument(sceneId), reply: nothing },
    browseAndOpen: { name: 'project:browseAndOpen', args: noArguments(), reply: orNull(decodeOpenProject) },
    launch: { name: 'project:launch', args: oneArgument(text), reply: nothing },
    browseForProject: { name: 'project:browseForProject', args: noArguments(), reply: textOrNull },
    saveScene: { name: 'project:saveScene', args: oneArgument(sceneSave), reply: nothing },
    readScene: { name: 'project:readScene', args: oneArgument(text), reply: text },
    createScene: { name: 'project:createScene', args: twoArguments(text, textOrNull), reply: decodeSceneChange },
    duplicateScene: { name: 'project:duplicateScene', args: twoArguments(sceneId, text), reply: decodeSceneChange },
    renameScene: { name: 'project:renameScene', args: twoArguments(sceneId, text), reply: decodeSceneChange },
    deleteScene: { name: 'project:deleteScene', args: oneArgument(sceneId), reply: decodeProjectContents },
    setStartScene: { name: 'project:setStartScene', args: oneArgument(sceneId), reply: decodeProjectContents },
    forget: { name: 'project:forget', args: oneArgument(text), reply: nothing },
    close: { name: 'project:close', args: noArguments(), reply: nothing },
    setSettings: { name: 'project:setSettings', args: oneArgument(decodeSettingsJson), reply: decodeProjectFile },
  },
  assets: {
    list: { name: 'assets:list', args: noArguments(), reply: decodeAssetManifest },
    openImport: { name: 'assets:openImport', args: twoArguments(texts, text), reply: decodeImportSessionState },
    browseAndOpenImport: { name: 'assets:browseAndOpenImport', args: oneArgument(text), reply: decodeImportSessionState },
    commitImport: {
      name: 'assets:commitImport',
      args: twoArguments(text, listDecoder(decodeImportPlanItem)),
      reply: decodeAssetImportResult,
    },
    cancelImport: { name: 'assets:cancelImport', args: oneArgument(text), reply: nothing },
    remove: { name: 'assets:remove', args: oneArgument(text), reply: decodeAssetChange },
    move: { name: 'assets:move', args: twoArguments(text, text), reply: decodeAssetChange },
    createFolder: { name: 'assets:createFolder', args: oneArgument(text), reply: decodeAssetChange },
    renameFolder: { name: 'assets:renameFolder', args: twoArguments(text, text), reply: decodeAssetChange },
    removeFolder: { name: 'assets:removeFolder', args: oneArgument(text), reply: decodeAssetChange },
    updateSettings: { name: 'assets:updateSettings', args: twoArguments(text, decodeAssetSettings), reply: nothing },
    readMaterials: {
      name: 'assets:readMaterials',
      args: noArguments(),
      reply: recordDecoder(checks.assetId, decodeMaterial),
    },
    createMaterial: { name: 'assets:createMaterial', args: twoArguments(text, decodeMaterial), reply: assetId },
    readPrefabs: { name: 'assets:readPrefabs', args: noArguments(), reply: recordDecoder(checks.assetId, text) },
    createPrefab: { name: 'assets:createPrefab', args: threeArguments(text, text, assetId), reply: assetId },
    saveMaterial: { name: 'assets:saveMaterial', args: twoArguments(text, decodeMaterial), reply: nothing },
    savePrefab: { name: 'assets:savePrefab', args: threeArguments(text, text, assetId), reply: nothing },
    readPhysicsMaterials: {
      name: 'assets:readPhysicsMaterials',
      args: noArguments(),
      reply: recordDecoder(checks.assetId, decodePhysicsMaterial),
    },
    createPhysicsMaterial: {
      name: 'assets:createPhysicsMaterial',
      args: twoArguments(text, decodePhysicsMaterial),
      reply: assetId,
    },
    savePhysicsMaterial: {
      name: 'assets:savePhysicsMaterial',
      args: twoArguments(text, decodePhysicsMaterial),
      reply: nothing,
    },
    revealInFileManager: { name: 'assets:reveal', args: oneArgument(text), reply: nothing },
  },
  scripts: {
    build: { name: 'scripts:build', args: noArguments(), reply: decodeScriptBuildResult },
    create: { name: 'scripts:create', args: oneArgument(text), reply: text },
    writeTypings: { name: 'scripts:writeTypings', args: oneArgument(text), reply: nothing },
  },
  build: {
    export: { name: 'build:export', args: noArguments(), reply: decodeExportResult },
    chooseOutputDir: { name: 'build:chooseOutputDir', args: oneArgument(text), reply: textOrNull },
    outputDirs: { name: 'build:outputDirs', args: noArguments(), reply: recordDecoder(checks.string, text) },
    revealOutput: { name: 'build:revealOutput', args: oneArgument(text), reply: nothing },
  },
  preferences: {
    loadLayouts: { name: 'prefs:loadLayouts', args: noArguments(), reply: decodeLayoutPreferences },
    saveLayouts: { name: 'prefs:saveLayouts', args: oneArgument(decodeLayoutPreferences), reply: nothing },
    loadShortcuts: { name: 'prefs:loadShortcuts', args: noArguments(), reply: decodeShortcutPreferences },
    saveShortcuts: { name: 'prefs:saveShortcuts', args: oneArgument(decodeShortcutPreferences), reply: nothing },
  },
  settings: {
    application: { name: 'settings:application', args: noArguments(), reply: decodeSettingsJson },
    setApplication: { name: 'settings:setApplication', args: oneArgument(decodeSettingsJson), reply: decodeSettingsJson },
  },
  devices: {
    status: { name: 'devices:status', args: noArguments(), reply: decodeDeviceServerStatus },
    start: { name: 'devices:start', args: noArguments(), reply: decodeDeviceServerStatus },
    stop: { name: 'devices:stop', args: noArguments(), reply: decodeDeviceServerStatus },
    launch: { name: 'devices:launch', args: oneArgument(decodeLaunchSnapshotJson), reply: orNull(decodeDeviceServerStatus) },
    saveSettings: { name: 'devices:saveSettings', args: oneArgument(decodeDeviceSettingsPatch), reply: decodeDeviceServerStatus },
    reclaimPort: { name: 'devices:reclaimPort', args: noArguments(), reply: decodeDeviceServerStatus },
    regenerateToken: { name: 'devices:regenerateToken', args: noArguments(), reply: decodeDeviceServerStatus },
    restart: { name: 'devices:restart', args: oneArgument(deviceId), reply: decodeDeviceServerStatus },
    screenshot: { name: 'devices:screenshot', args: oneArgument(deviceId), reply: orNull(decodeDeviceScreenshot) },
    revealScreenshot: { name: 'devices:revealScreenshot', args: oneArgument(text), reply: nothing },
  },
};

/**
 * The messages that are no call and reply. All but one are the host speaking
 * first — a project that changed under another window, an export's progress,
 * the device server's status, the lines a device logged, Three Studio's
 * settings changed, a file of its own data not read —, and one is the window
 * telling and not asking.
 */
export const EVENTS = {
  projectChanged: { name: 'project:changed', decode: decodeProjectContents },
  buildProgress: { name: 'build:progress', decode: decodeExportProgress },
  devicesChanged: { name: 'devices:changed', decode: decodeDeviceServerStatus },
  devicesLog: { name: 'devices:log', decode: decodeDeviceLogs },
  settingsChanged: { name: 'settings:changed', decode: decodeSettingsJson },
  appDataRefused: { name: 'appData:refused', decode: decodeAppDataNotice },
  setDirty: { name: 'project:setDirty', decode: flag },
} as const satisfies Record<string, HostEvent<unknown>>;
