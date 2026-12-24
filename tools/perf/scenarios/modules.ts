import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { isRecord, isSceneId } from '@three-studio/core';
import { openProject } from '@three-studio/project';
import { everythingMeasured, type Measured } from '../../../test/bench/measured';
import { baseScene } from '../../../test/bench/moduleBench';
import { type ModuleScene, writeModulesProject } from '../generate/modules';
import { type CdpSession, decodeNumbers, entityIdsAt, freePort, numberAt, runInPage, stringAt } from '../launch/cdp';
import { launchEditor, shellEnvironment } from '../launch/electron';
import {
  destroyAllBut,
  poseEditorCamera,
  pressPlay,
  pressStop,
  rendererCounts,
  sceneLoaded,
  settleDraws,
  windowShape,
} from '../page/editor';
import { countFrames, waitFrames } from '../page/frames';
import { type MetricSpec, metricsOf, type ScenarioResult } from '../report/results';
import { weighScripts, weightsOf } from '../report/weights';
import { projectHost } from '../registries';
import { type ScenarioContext, finished, prepared } from './context';
import { allocationsOver, captureView, checkExit, heapReading, oneWindow } from './readings';

/*
 * S8 — Modules: what each feature costs alone, the kernel's and the modules'
 * alike, against one base scene. Its weight in the player and in the editor's
 * window; then its own scene, in a launch of its own, uncapped: the first Play
 * of a window, a frame in the edit view and in Play, what is held, and what
 * destroying its entities gives back. `test/bench/` says what each one is.
 */

const exec = promisify(execFile);

/** How long a frame is read for: a mean, since the page's timer steps by 0.1 ms and a light scene's frame takes five. */
const READING_MS = 2000;
/**
 * How long a view draws before its frame is read. Its first quarter of a second takes two thirds of what follows, and the
 * longer the page was held up just before, the more of the reading is that quick: a Play that started 140 ms sooner passed
 * for frames 5 % slower.
 */
const SETTLING_MS = 500;
const ALLOCATION_FRAMES = 300;
/** Between a destruction and what is held after it: three lets go what a frame no longer draws. */
const GIVING_BACK_FRAMES = 60;

const WEIGHTS: readonly [string, MetricSpec][] = [
  ['player.bytes', { kind: 'memory', unit: 'B' }],
  ['window.bytes', { kind: 'memory', unit: 'B' }],
];
const FRAME: readonly [string, MetricSpec][] = [
  ['start.firstFrameMs', { kind: 'timing', unit: 'ms' }],
  ['edit.frameMs', { kind: 'timing', unit: 'ms' }],
  ['play.frameMs', { kind: 'timing', unit: 'ms' }],
  ['play.scriptMs', { kind: 'timing', unit: 'ms' }],
  ['drawCalls', { kind: 'count', unit: '' }],
  ['heapBytes', { kind: 'memory', unit: 'B' }],
  ['gpuBytes', { kind: 'memory', unit: 'B' }],
  ['allocBytesPerFrame', { kind: 'reported', unit: 'B' }],
];

/** What destroying `units` reads. A hundred go in a millisecond, where one step of the page's timer is past the budget. */
function givenBack(units: number): readonly [string, MetricSpec][] {
  if (units === 0) return [];
  return [
    ['givenBack.ms', { kind: units < 1000 ? 'reported' : 'timing', unit: 'ms' }],
    ['givenBack.heapBytes', { kind: 'memory', unit: 'B' }],
    ['givenBack.gpuBytes', { kind: 'memory', unit: 'B' }],
  ];
}

/** Every metric, `modules.<id>.*`: what a feature is read for depends on what it puts in a scene. */
export function moduleMetrics(measured: readonly Measured[]): ReadonlyMap<string, MetricSpec> {
  return new Map(
    measured.flatMap(({ id, bench, environment }) =>
      [
        ...WEIGHTS,
        ...(bench ?? environment ? FRAME : []),
        ...givenBack(bench?.count.app ?? 0),
      ].map(([name, spec]): [string, MetricSpec] => [`modules.${id}.${name}`, spec]),
    ),
  );
}

export interface ModulesSubject {
  readonly project: string;
  /** The player built with its source maps, which the one that ships has not. */
  readonly player: string;
  readonly scenes: readonly ModuleScene[];
}

export function decodeModulesSubject(value: unknown): ModulesSubject {
  if (!isRecord(value) || !Array.isArray(value['scenes'])) throw new Error('not a subject');
  const scenes = value['scenes'].map((scene: unknown): ModuleScene => {
    if (!isRecord(scene)) throw new Error('not a scene');
    const { sceneId } = scene;
    if (!isSceneId(sceneId)) throw new Error('expected a scene id at "sceneId"');
    return { id: stringAt(scene, 'id'), sceneId, stays: entityIdsAt(scene, 'stays'), units: numberAt(scene, 'units') };
  });
  return { project: stringAt(value, 'project'), player: stringAt(value, 'player'), scenes };
}

/** The player as `npm run build:web` builds it, and its maps beside it. */
async function buildMappedPlayer(repo: string, out: string): Promise<void> {
  await exec(
    process.execPath,
    [join(repo, 'node_modules/vite/bin/vite.js'), 'build', '--sourcemap', 'hidden', '--outDir', out, '--logLevel', 'warn'],
    { cwd: join(repo, 'apps/web-template'), env: shellEnvironment(/^STUDIO_/) },
  );
}

/** What each feature weighs in what ships, as metrics. */
async function weigh(repo: string, player: string, measured: readonly Measured[]): Promise<Record<string, number>> {
  const weights: Record<string, number> = {};
  for (const [name, folder] of [
    ['player', join(player, 'player')],
    ['window', join(repo, 'apps/desktop/out/renderer/assets')],
  ] as const) {
    for (const [id, bytes] of weightsOf(await weighScripts(repo, folder), measured)) weights[`modules.${id}.${name}.bytes`] = bytes;
  }
  return weights;
}

/** How long scripts have run in a page, in seconds, from a `Performance.getMetrics` reply. */
export function scriptSecondsOf(reply: Record<string, unknown>): number {
  const { metrics } = reply;
  const found = Array.isArray(metrics)
    ? metrics.find((metric: unknown) => isRecord(metric) && metric['name'] === 'ScriptDuration')
    : undefined;
  if (!isRecord(found)) throw new Error('the page counts no ScriptDuration');
  return numberAt(found, 'value');
}

/** A frame and its script, in ms, the mean of `READING_MS` of them once the view has settled. */
async function meanFrame(session: CdpSession): Promise<{ frameMs: number; scriptMs: number }> {
  await runInPage(session, countFrames, SETTLING_MS);
  const scriptSeconds = async (): Promise<number> => scriptSecondsOf(await session.send('Performance.getMetrics'));
  const before = await scriptSeconds();
  const { ms = Number.NaN, frames = Number.NaN } = decodeNumbers(await runInPage(session, countFrames, READING_MS));
  const after = await scriptSeconds();
  return { frameMs: ms / frames, scriptMs: ((after - before) * 1000) / frames };
}

/** Where the base scene's camera stands, which the edit view's takes too: both views draw one shot. */
function shot(): Parameters<typeof poseEditorCamera>[0] {
  for (const { entity, components } of baseScene()) {
    for (const component of components) {
      if (component.type !== 'camera') continue;
      return { position: entity.transform.position, rotation: entity.transform.rotation, fov: component.fov };
    }
  }
  throw new Error('the base scene has no camera');
}

/** What is held once everything collectable is collected. */
async function held(session: CdpSession): Promise<{ drawCalls: number; heapBytes: number; gpuBytes: number }> {
  const { heapBytes } = await heapReading(session);
  const { drawCalls = Number.NaN, gpuBytes = Number.NaN } = decodeNumbers(await runInPage(session, rendererCounts, undefined));
  return { drawCalls, heapBytes, gpuBytes };
}

async function measure(
  context: ScenarioContext,
  project: string,
  scene: ModuleScene,
  settleFrames: number,
  label: string,
): Promise<{ metrics: Record<string, number>; window: Record<string, number> }> {
  await (await openProject(projectHost(), project)).setStartScene(scene.sceneId);
  const editor = await launchEditor({
    repo: context.repo,
    runDir: context.runDir,
    project,
    mode: 'uncapped',
    label,
    port: await freePort(),
  });
  try {
    const { session } = editor;
    await session.send('Performance.enable');
    await runInPage(session, sceneLoaded, undefined);
    const window = decodeNumbers(await runInPage(session, windowShape, undefined));
    await runInPage(session, poseEditorCamera, shot());
    await runInPage(session, settleDraws, 30);
    const edit = await meanFrame(session);
    if (context.shots !== null) await captureView(session, 'edit', 'uncapped', join(context.shots, `${label}-edit.png`));

    const started = decodeNumbers(await runInPage(session, pressPlay, undefined, 180_000));
    // Its settling is counted in steps of a sixtieth, and an uncapped frame is far shorter.
    await runInPage(session, countFrames, (settleFrames * 1000) / 60);
    await runInPage(session, settleDraws, 30);
    const play = await meanFrame(session);
    const allocations = await allocationsOver(session, ALLOCATION_FRAMES, context.repo);
    const atWork = await held(session);
    if (context.shots !== null) await captureView(session, 'game', 'uncapped', join(context.shots, `${label}-play.png`));

    const readings: Record<string, number> = {
      'start.firstFrameMs': started['gameShownMs'] ?? Number.NaN,
      'edit.frameMs': edit.frameMs,
      'play.frameMs': play.frameMs,
      'play.scriptMs': play.scriptMs,
      ...atWork,
      allocBytesPerFrame: allocations.bytesPerFrame,
    };
    if (scene.units > 0) {
      const destroyed = decodeNumbers(await runInPage(session, destroyAllBut, scene.stays));
      if (destroyed['units'] !== scene.units) throw new Error(`${label} destroyed ${destroyed['units']} units of ${scene.units}`);
      await runInPage(session, waitFrames, GIVING_BACK_FRAMES);
      const after = await held(session);
      readings['givenBack.ms'] = destroyed['ms'] ?? Number.NaN;
      readings['givenBack.heapBytes'] = after.heapBytes;
      readings['givenBack.gpuBytes'] = after.gpuBytes;
    }
    await runInPage(session, pressStop, undefined);

    checkExit(label, 'uncapped', await editor.finish());
    context.say(
      `${label}: first frame ${readings['start.firstFrameMs']?.toFixed(0)} ms, edit ${edit.frameMs.toFixed(2)} ms, ` +
        `play ${play.frameMs.toFixed(2)} ms, given back in ${readings['givenBack.ms']?.toFixed(1) ?? '-'} ms`,
    );
    return {
      metrics: Object.fromEntries(Object.entries(readings).map(([name, value]) => [`modules.${scene.id}.${name}`, value])),
      window,
    };
  } catch (error) {
    editor.kill();
    throw error;
  }
}

export async function modulesScenario(context: ScenarioContext): Promise<ScenarioResult> {
  const measured = await everythingMeasured();
  const settling = new Map(measured.map(({ id, bench }) => [id, bench?.settleFrames ?? 0]));
  const read = (subject: ModulesSubject, scene: ModuleScene, label: string): ReturnType<typeof measure> =>
    measure(context, subject.project, scene, settling.get(scene.id) ?? 0, label);

  const subject = await prepared(
    context,
    'S8',
    async (folder) => {
      const player = join(folder, 'player');
      await buildMappedPlayer(context.repo, player);
      const { path, scenes } = await writeModulesProject(folder, measured);
      const made: ModulesSubject = { project: path, player, scenes };
      // Not recorded: warms the harness's application data. A scene's own pipelines are cold in its
      // first launch, which a median of three leaves out, and an A/B's pair 0 throws away.
      for (const scene of scenes.slice(0, 1)) await read(made, scene, 'S8-warmup');
      return made;
    },
    decodeModulesSubject,
  );
  try {
    const weights = await weigh(context.repo, subject.player, measured);
    const launches: Record<string, number>[] = [];
    const windows: Record<string, number>[] = [];
    for (let n = 1; n <= context.launches; n += 1) {
      let metrics = weights;
      for (const scene of subject.scenes) {
        const reading = await read(subject, scene, `S8-${n}-${scene.id}`);
        metrics = { ...metrics, ...reading.metrics };
        windows.push(reading.window);
      }
      launches.push(metrics);
    }
    return { metrics: metricsOf(moduleMetrics(measured), launches), window: oneWindow('S8', windows), notes: [] };
  } finally {
    await finished(context, 'S8');
  }
}
