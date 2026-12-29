import { execFile } from 'node:child_process';
import { readdir, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, posix } from 'node:path';
import { promisify } from 'node:util';
import {
  ASSETS_DIR,
  CACHE_DIR,
  assertDefined,
  createAssetId,
  decodeAssetSnapshot,
  formatDiagnostics,
  isRecord,
  readAssetManifest,
  writeDocument,
  type AssetDelta,
} from '@three-studio/core';
import { openProject, type Project } from '@three-studio/project';
import {
  ASSETS,
  SECOND_SCENE,
  assetTextures,
  plainMaterial,
  repaintAssetTexture,
  writeAssetTexture,
  writeAssetsProject,
  writeBigTexture,
} from '../generate/projects';
import { builtInRegistries, projectHost } from '../registries';
import { type CdpSession, decodeNumbers, freePort, numberAt, recordAt, runInPage, stringAt } from '../launch/cdp';
import { type EditorInstance, launchEditor, shellEnvironment } from '../launch/electron';
import { assetAction, assetArrived, assetsLoaded, importTexture, listAssets, watchAsset } from '../page/editor';
import { type MetricSpec, metricsOf, type ScenarioResult } from '../report/results';
import { median } from '../report/stats';
import { type ScenarioContext, finished, prepared, scenarioFolder } from './context';
import { exportProject } from './export';
import { checkExit } from './readings';

/*
 * S5 — Assets: 3 000 textures in 30 folders. The scan in Node, warm, cold and
 * fresh, and the project exported whole, here and by the command line; the
 * editor's own gestures on them, timed end to end; what each carries over IPC,
 * counted as its JSON; and one big texture imported.
 *
 * The bytes are taken in Node, from the open project the IPC handlers ask:
 * `window.studio` is frozen, so the renderer cannot be shown what crossed. What
 * a gesture carries is the delta the project tells its host, which the main
 * sends each window; its reply is a number.
 *
 * The window's preload decodes every reply before the page sees it, and the
 * assets' snapshot is by far the largest: `ipc.listMs` includes that decoding, and
 * `node.decodeListMs` reads it alone, so that a rise in the list can be told
 * apart from a rise in the decoder.
 */

/**
 * Each gesture this many times, there and back: a move takes a few
 * milliseconds, and six samples left its median moving by a fifth from one run
 * to the next; twenty still left it 2.6 % apart across an A/B of one commit.
 */
const GESTURES = 20;

/**
 * The scan's untimed passes, then its timed ones. Each launch of an A/B is a
 * process of its own, and the first scans of a fresh process are the JIT's:
 * five scans timed from cold came out a fifth slower than five after the
 * preparation had scanned once.
 */
const SCAN_WARMUPS = 3;
const SCANS = 9;
const COLD_SCANS = 5;
/** Exports, as scans: the first ones of a process are the JIT's. */
const EXPORT_WARMUPS = 2;
const EXPORTS = 5;
/** Runs of the command line, each a process of its own: the first one only fills the disk's cache. */
const COMMAND_WARMUPS = 1;
const COMMANDS = 5;
/** `big.png`'s imports a launch, each undone before the next. */
const IMPORTS = 3;
/** Moves asked in one window and heard in a second, there and back; textures repainted and put back, each with a focus. */
const HEARD_BESIDE = 10;
const REPAINTS = 5;
const LISTS = 9;
/** The decoder's untimed passes, then its timed ones: the same JIT warm-up as the scan's. */
const DECODE_WARMUPS = 3;
const DECODES = 9;

const METRICS: ReadonlyMap<string, MetricSpec> = new Map<string, MetricSpec>([
  ['node.scanWarmMs', { kind: 'timing', unit: 'ms' }],
  ['node.scanColdMs', { kind: 'timing', unit: 'ms' }],
  ['node.scanFreshMs', { kind: 'timing', unit: 'ms' }],
  ['node.exportMs', { kind: 'timing', unit: 'ms' }],
  ['cli.buildMs', { kind: 'timing', unit: 'ms' }],
  ['node.decodeListMs', { kind: 'timing', unit: 'ms' }],
  ['ipc.listMs', { kind: 'timing', unit: 'ms' }],
  ['ipc.listBytes', { kind: 'count', unit: 'B' }],
  // Shown, not judged: a move takes 5.6 ms, and on one commit against itself
  // its medians fell 0.2 ms apart, 4.3 %, with forty moves a launch.
  ['move.ms', { kind: 'reported', unit: 'ms' }],
  ['move.bytes', { kind: 'count', unit: 'B' }],
  ['renameFolder.ms', { kind: 'timing', unit: 'ms' }],
  ['renameFolder.bytes', { kind: 'count', unit: 'B' }],
  // The gesture after which a window used to read the whole manifest again.
  ['createMaterial.ms', { kind: 'timing', unit: 'ms' }],
  ['createMaterial.bytes', { kind: 'count', unit: 'B' }],
  ['import.ms', { kind: 'timing', unit: 'ms' }],
  // Shown, not judged: the longest of a few hundred answers.
  ['import.mainStallMs', { kind: 'reported', unit: 'ms' }],
  ['node.rescanMs', { kind: 'timing', unit: 'ms' }],
  // Shown, not judged: between two processes, a few milliseconds each.
  ['secondWindow.ms', { kind: 'reported', unit: 'ms' }],
  ['focus.ms', { kind: 'reported', unit: 'ms' }],
]);

/** What a value weighs as the JSON that carries it, in UTF-8 bytes. */
export function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

/**
 * A delta's bytes, each file's time cut to the millisecond: a file the gesture
 * just wrote has the time it was written at, whose decimals vary in number, and
 * a count that moved by a byte from one run to the next would read as changed.
 */
function deltaBytes(delta: AssetDelta): number {
  return jsonBytes({ ...delta, entries: delta.entries.map((entry) => ({ ...entry, modifiedAt: Math.trunc(entry.modifiedAt) })) });
}

interface Subject {
  /** One texture, by its path in the project. */
  readonly asset: string;
  /** Where it is moved to and back from, under `assets/`. */
  readonly to: string;
  /** A folder of textures, under `assets/`, renamed and back. */
  readonly folder: string;
}

/** The folder an asset sits in, under `assets/`. */
function folderOf(assetPath: string): string {
  return posix.dirname(assetPath).slice(ASSETS_DIR.length + 1);
}

/** The project on disk, opened as the desktop main opens it: once, before anything is timed. */
const opened = (path: string): Promise<Project> => openProject(projectHost(), path);

/** Where the subject's texture lands when it is moved. */
const landedAt = (subject: Subject): string => `${ASSETS_DIR}/${subject.to}/${basename(subject.asset)}`;

/** The material each launch creates and removes, and where its file goes. */
const MATERIAL = 'Perf';
const MATERIAL_PATH = `${ASSETS_DIR}/materials/${MATERIAL}.material.json`;

interface Bytes {
  readonly list: number;
  readonly move: number;
  readonly renameFolder: number;
  readonly createMaterial: number;
}

/**
 * What the opening and each gesture carry over IPC, told in Node by the open
 * project, each gesture undone after: a move there and back, a folder renamed
 * and back, a material created and removed.
 */
export async function ipcBytes(path: string, subject: Subject): Promise<Bytes> {
  let told: AssetDelta[] = [];
  const project = await openProject({ ...projectHost(), onAssetsChanged: (delta) => told.push(delta) }, path);
  const toldBy = async (gesture: () => Promise<unknown>): Promise<number> => {
    told = [];
    await gesture();
    const [delta] = told;
    if (delta === undefined || told.length > 1) throw new Error(`a gesture told ${told.length} changes, not one`);
    return deltaBytes(delta);
  };
  const list = jsonBytes(await project.listAssets());
  const move = await toldBy(() => project.moveAsset(subject.asset, subject.to));
  await project.moveAsset(landedAt(subject), folderOf(subject.asset));
  const renamedTo = `${basename(subject.folder)}-renamed`;
  const renameFolder = await toldBy(() => project.renameAssetFolder(subject.folder, renamedTo));
  await project.renameAssetFolder(posix.join(posix.dirname(subject.folder), renamedTo), basename(subject.folder));
  const registries = builtInRegistries();
  const kind = assertDefined(registries.assetKinds.get('material'), 'the material kind');
  const text = writeDocument(registries, kind, plainMaterial());
  const created = await toldBy(() => project.createDocument(kind.id, MATERIAL, text, createAssetId()));
  await project.removeAsset(MATERIAL_PATH);
  return { list, move, renameFolder, createMaterial: created };
}

/** Removes every index of `.studio/`: what a scan of a fresh checkout finds. */
async function removeIndexes(project: string): Promise<void> {
  const cache = join(project, CACHE_DIR);
  for (const name of await readdir(cache)) {
    if (name.endsWith('.index.json')) await rm(join(cache, name));
  }
}

/**
 * The scan warm, with its own index removed, and with every index removed: the
 * medians. Each on a project opened for it, outside the clock: one that has
 * looked at its assets holds them, and answers from memory.
 */
async function scanTimings(path: string): Promise<{ warm: number; cold: number; fresh: number }> {
  const timed = async (): Promise<number> => {
    const project = await opened(path);
    const started = performance.now();
    await project.listAssets();
    return performance.now() - started;
  };
  for (let n = 0; n < SCAN_WARMUPS; n += 1) await timed();
  const warm: number[] = [];
  for (let n = 0; n < SCANS; n += 1) warm.push(await timed());
  const cold: number[] = [];
  for (let n = 0; n < COLD_SCANS; n += 1) {
    // Every sidecar read again, and nothing else.
    await rm(join(path, CACHE_DIR, 'assets.index.json'), { force: true });
    cold.push(await timed());
  }
  const fresh: number[] = [];
  for (let n = 0; n < COLD_SCANS; n += 1) {
    await removeIndexes(path);
    fresh.push(await timed());
  }
  return { warm: median(warm), cold: median(cold), fresh: median(fresh) };
}

/**
 * A look at the open project's folder that finds nothing changed, as each focus
 * of a window takes: the median. Refused when a look tells a change, which
 * would time something else; `before` runs ahead of each, for the test of that.
 */
export async function rescanTiming(path: string, before: () => Promise<void> = async () => undefined): Promise<number> {
  let told = 0;
  const project = await openProject({ ...projectHost(), onAssetsChanged: () => (told += 1) }, path);
  await project.listAssets();
  const times: number[] = [];
  for (let n = 0; n < SCAN_WARMUPS + SCANS; n += 1) {
    await before();
    const started = performance.now();
    await project.rescan();
    if (n >= SCAN_WARMUPS) times.push(performance.now() - started);
    if (told > 0) throw new Error('a look at a project nobody changed found something changed');
  }
  return median(times);
}

/** The project exported whole — its 3 000 assets and the player —, the median. */
async function exportTiming(context: ScenarioContext, project: string): Promise<number> {
  const out = join(scenarioFolder(context, 'S5'), 'export');
  const times: number[] = [];
  for (let n = 0; n < EXPORT_WARMUPS + EXPORTS; n += 1) {
    const started = performance.now();
    await exportProject(context.repo, project, out);
    if (n >= EXPORT_WARMUPS) times.push(performance.now() - started);
  }
  return median(times);
}

const exec = promisify(execFile);

/**
 * The same export by the command line `repo` built, from its launch to its
 * exit, the median: `node.exportMs`, and what a process of its own adds — Node
 * and the bundle loaded, the project opened, code no run before has warmed.
 */
async function commandTiming(context: ScenarioContext, project: string): Promise<number> {
  const args = [join(context.repo, 'apps/cli/dist/cli.js'), 'build', project, '--out', join(scenarioFolder(context, 'S5'), 'built')];
  const times: number[] = [];
  for (let n = 0; n < COMMAND_WARMUPS + COMMANDS; n += 1) {
    const started = performance.now();
    await exec(process.execPath, args, { env: shellEnvironment(/^PERF_/) });
    if (n >= COMMAND_WARMUPS) times.push(performance.now() - started);
  }
  return median(times);
}

/**
 * The median time the snapshot's two decodings take: the preload's, of the
 * envelope and the JSON, then the window's, of each asset's settings by its
 * kind. It decodes what came out of a JSON round trip, as the window's reply
 * does after structured cloning: fresh objects, none the scan still holds. A
 * manifest the preload refuses, or an asset the window refuses, throws — the
 * editor would not show it either.
 */
export async function decodeListTiming(path: string): Promise<number> {
  const registries = builtInRegistries();
  const snapshot: unknown = JSON.parse(JSON.stringify(await (await opened(path)).listAssets()));
  const decode = (): void => {
    const decoded = decodeAssetSnapshot(snapshot);
    if (!decoded.ok) throw new Error(formatDiagnostics('the project’s assets', decoded.diagnostics));
    const read = readAssetManifest(registries, decoded.value.manifest);
    const refused = read.refused[0];
    if (refused !== undefined) throw new Error(formatDiagnostics(refused.path, refused.diagnostics));
  };
  for (let n = 0; n < DECODE_WARMUPS; n += 1) decode();
  const times: number[] = [];
  for (let n = 0; n < DECODES; n += 1) {
    const started = performance.now();
    decode();
    times.push(performance.now() - started);
  }
  return median(times);
}

interface TimedImport {
  readonly ms: number;
  readonly stallMs: number;
  /** The copy the import made, as a report line says it. */
  readonly copy: string;
}

/**
 * `big.png` imported through the window, then removed with its copy, so the
 * next one finds the project as this one did.
 */
async function timeImport(session: CdpSession, project: string, big: string): Promise<TimedImport> {
  const imported = await runInPage(session, importTexture, big, 120_000);
  if (!isRecord(imported)) throw new Error('an import that answered nothing');
  const copy = imported['importedPath'];
  if (typeof copy !== 'string') throw new Error(`${big} was imported with no scaled copy`);
  const { size } = await stat(join(project, copy));
  await runInPage(session, assetAction, { kind: 'remove', path: stringAt(imported, 'path') }, 60_000);
  // Left behind by the removal, as any copy is: the cache goes whole or not at all.
  await rm(join(project, dirname(copy)), { recursive: true, force: true });
  return { ms: numberAt(imported, 'ms'), stallMs: numberAt(imported, 'stallMs'), copy: `${copy}, ${size} B` };
}

/**
 * A second window on the project's other scene, opened once the first has been
 * measured alone: how long a move asked in the first takes to reach it, and how
 * long after a focus a texture repainted on disk reaches the first. The medians.
 */
async function measureBeside(editor: EditorInstance, project: string, subject: Subject): Promise<{ besideMs: number; focusMs: number }> {
  const beside = await editor.openBeside(SECOND_SCENE);
  await runInPage(beside.session, assetsLoaded, ASSETS.textures, 120_000);
  /** From when `act` says it acted to when `session`'s window holds another asset at `path`. */
  const reaches = async (session: CdpSession, path: string, act: () => Promise<number>): Promise<number> => {
    await runInPage(session, watchAsset, path, 10_000);
    const at = await act();
    return numberAt(decodeNumbers(await runInPage(session, assetArrived, undefined, 60_000)), 'at') - at;
  };
  const move = async (path: string, folder: string): Promise<number> =>
    numberAt(decodeNumbers(await runInPage(editor.session, assetAction, { kind: 'move', path, folder }, 60_000)), 'askedAt');
  const heard: number[] = [];
  for (let n = 0; n < HEARD_BESIDE; n += 1) {
    heard.push(await reaches(beside.session, landedAt(subject), () => move(subject.asset, subject.to)));
    heard.push(await reaches(beside.session, subject.asset, () => move(landedAt(subject), folderOf(subject.asset))));
  }

  const [, texture] = assetTextures(ASSETS);
  if (texture === undefined) throw new Error('the assets recipe has no second texture');
  const focused: number[] = [];
  for (let n = 0; n < REPAINTS; n += 1) {
    for (const paint of [repaintAssetTexture, writeAssetTexture]) {
      focused.push(
        await reaches(editor.session, texture.path, async () => {
          await paint(project, texture);
          return editor.raiseFocus();
        }),
      );
    }
  }
  if (beside.errors.length > 0) throw new Error(`the second window logged errors: ${beside.errors.join('\n')}`);
  return { besideMs: median(heard), focusMs: median(focused) };
}

async function measureEditor(
  context: ScenarioContext,
  { project, subject, big }: Pick<Prepared, 'project' | 'subject' | 'big'>,
  label: string,
): Promise<{ readonly metrics: Record<string, number>; readonly copy: string }> {
  const editor = await launchEditor({
    repo: context.repo,
    runDir: context.runDir,
    project,
    mode: 'display',
    label,
    port: await freePort(),
    inspectPort: await freePort(),
  });
  try {
    await runInPage(editor.session, assetsLoaded, ASSETS.textures, 120_000);
    const ms = async (action: Parameters<typeof assetAction>[0]): Promise<number> =>
      decodeNumbers(await runInPage(editor.session, assetAction, action, 120_000))['ms'] ?? Number.NaN;
    const lists: number[] = [];
    for (let n = 0; n < LISTS; n += 1) {
      lists.push(decodeNumbers(await runInPage(editor.session, listAssets, undefined, 60_000))['ms'] ?? Number.NaN);
    }
    const moves: number[] = [];
    const renames: number[] = [];
    const creations: number[] = [];
    const renamedTo = `${posix.dirname(subject.folder)}/${basename(subject.folder)}-renamed`;
    for (let n = 0; n < GESTURES; n += 1) {
      moves.push(await ms({ kind: 'move', path: subject.asset, folder: subject.to }));
      moves.push(await ms({ kind: 'move', path: landedAt(subject), folder: folderOf(subject.asset) }));
      renames.push(await ms({ kind: 'renameFolder', folder: subject.folder, name: basename(renamedTo) }));
      renames.push(await ms({ kind: 'renameFolder', folder: renamedTo, name: basename(subject.folder) }));
      creations.push(await ms({ kind: 'createMaterial', name: MATERIAL, id: createAssetId(), material: plainMaterial() }));
      await ms({ kind: 'remove', path: MATERIAL_PATH });
    }
    const imports: TimedImport[] = [];
    for (let n = 0; n < IMPORTS; n += 1) imports.push(await timeImport(editor.session, project, big));
    const beside = await measureBeside(editor, project, subject);
    const exit = await editor.finish();
    checkExit(label, 'display', exit);
    const importMs = median(imports.map((it) => it.ms));
    const stallMs = Math.max(...imports.map((it) => it.stallMs));
    context.say(
      `${label}: list ${median(lists).toFixed(0)} ms, move ${median(moves).toFixed(0)} ms, a material ${median(creations).toFixed(0)} ms, ` +
        `import ${importMs.toFixed(0)} ms, the main held ${stallMs.toFixed(0)} ms, ` +
        `a second window hears a move in ${beside.besideMs.toFixed(0)} ms, a focus finds a file in ${beside.focusMs.toFixed(0)} ms`,
    );
    return {
      metrics: {
        'ipc.listMs': median(lists),
        'move.ms': median(moves),
        'renameFolder.ms': median(renames),
        'createMaterial.ms': median(creations),
        'import.ms': importMs,
        'import.mainStallMs': stallMs,
        'secondWindow.ms': beside.besideMs,
        'focus.ms': beside.focusMs,
      },
      copy: imports.at(-1)?.copy ?? 'none',
    };
  } catch (error) {
    editor.kill();
    throw error;
  }
}

interface Prepared {
  readonly project: string;
  readonly subject: Subject;
  /** The texture each launch imports, beside the project. */
  readonly big: string;
  readonly bytes: Bytes;
}

function decodePrepared(value: unknown): Prepared {
  if (!isRecord(value)) throw new Error('not a subject');
  const subject = recordAt(value, 'subject');
  const bytes = recordAt(value, 'bytes');
  return {
    project: stringAt(value, 'project'),
    subject: { asset: stringAt(subject, 'asset'), to: stringAt(subject, 'to'), folder: stringAt(subject, 'folder') },
    big: stringAt(value, 'big'),
    bytes: {
      list: numberAt(bytes, 'list'),
      move: numberAt(bytes, 'move'),
      renameFolder: numberAt(bytes, 'renameFolder'),
      createMaterial: numberAt(bytes, 'createMaterial'),
    },
  };
}

export async function assetsScenario(context: ScenarioContext): Promise<ScenarioResult> {
  const ready = await prepared(
    context,
    'S5',
    async (folder) => {
      const project = await writeAssetsProject(folder);
      const big = await writeBigTexture(folder);
      const [first] = assetTextures(ASSETS);
      if (first === undefined) throw new Error('the assets recipe has no texture');
      const subject: Subject = { asset: first.path, to: 'textures/pack-01', folder: 'textures/pack-02' };
      const bytes = await ipcBytes(project, subject);
      await measureEditor(context, { project, subject, big }, 'S5-warmup');
      return { project, subject, big, bytes };
    },
    decodePrepared,
  );
  try {
    const launches: Record<string, number>[] = [];
    const notes: string[] = [];
    for (let n = 1; n <= context.launches; n += 1) {
      const scan = await scanTimings(ready.project);
      const rescanMs = await rescanTiming(ready.project);
      const decodeListMs = await decodeListTiming(ready.project);
      const exportMs = await exportTiming(context, ready.project);
      const commandMs = await commandTiming(context, ready.project);
      const editor = await measureEditor(context, ready, `S5-${n}`);
      notes.push(`S5-${n}: the imported big.png's copy, ${editor.copy}`);
      launches.push({
        'node.scanWarmMs': scan.warm,
        'node.scanColdMs': scan.cold,
        'node.scanFreshMs': scan.fresh,
        'node.rescanMs': rescanMs,
        'node.exportMs': exportMs,
        'cli.buildMs': commandMs,
        'node.decodeListMs': decodeListMs,
        'ipc.listBytes': ready.bytes.list,
        'move.bytes': ready.bytes.move,
        'renameFolder.bytes': ready.bytes.renameFolder,
        'createMaterial.bytes': ready.bytes.createMaterial,
        ...editor.metrics,
      });
    }
    return { metrics: metricsOf(METRICS, launches), window: null, notes };
  } finally {
    await finished(context, 'S5');
  }
}
