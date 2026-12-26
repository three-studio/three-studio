import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { isRecord } from '@three-studio/core';
import { writeBodyProject, writeRenderProject } from '../generate/projects';
import { stringAt } from '../launch/cdp';
import { serveFolder } from '../launch/serve';
import { type MetricSpec, metricsOf, type ScenarioResult } from '../report/results';
import { type ScenarioContext, finished, prepared } from './context';
import { exportProject } from './export';
import { folderBytes, measureBuild, oneWindow, slowFirstFrame, warmFiles } from './readings';

/*
 * S7 — Player: the render scene exported, as a person's browser first sees it.
 *
 * The first frame is measured from a local server, in a fresh Chrome profile
 * per launch — every launch a first visit, so there is no warm-up to throw
 * away —, then on a slow network, where what a game downloads decides it: from
 * this computer, a megabyte less of player changes nothing one can read. There
 * the scene is read twice, as it is and with one box that falls, since physics
 * is most of what a player can weigh.
 */

/** A chunk's file name less the hash Vite puts before `.js`: `main.023189e1.js` is `main`. */
const HASHED_CHUNK = /^(.+)\.[A-Za-z0-9_-]{8}\.js$/;

/**
 * The chunks read here: the kernel's, which every game has, and the device
 * client. What a module weighs is over several, and scenario 8's to add up.
 */
const CHUNKS: readonly string[] = ['main', 'client'];

/**
 * The chunks `named` of the given folders, by their name without the hash, with
 * their raw and gzipped bytes. The hash changes with every edit, and a metric
 * named after it would be a new metric each time, compared with nothing.
 */
export async function chunkTable(
  folders: readonly string[],
  named: readonly string[],
): Promise<Map<string, { bytes: number; gzipBytes: number }>> {
  const table = new Map<string, { bytes: number; gzipBytes: number }>();
  for (const folder of folders) {
    for (const file of (await readdir(folder)).sort()) {
      if (!file.endsWith('.js')) continue;
      const name = HASHED_CHUNK.exec(file)?.[1] ?? file.slice(0, -'.js'.length);
      if (!named.includes(name)) continue;
      if (table.has(name)) throw new Error(`two chunks would be named ${name}, the second in ${folder}/${file}`);
      const bytes = await readFile(join(folder, file));
      table.set(name, { bytes: bytes.length, gzipBytes: gzipSync(bytes, { level: 9 }).length });
    }
  }
  return new Map([...table].sort(([a], [b]) => a.localeCompare(b)));
}

function metricTable(chunks: Iterable<string>): ReadonlyMap<string, MetricSpec> {
  return new Map<string, MetricSpec>([
    ...[...chunks].flatMap((name): [string, MetricSpec][] => [
      [`chunk.${name}.bytes`, { kind: 'count', unit: 'B' }],
      [`chunk.${name}.gzipBytes`, { kind: 'count', unit: 'B' }],
    ]),
    ['export.bytes', { kind: 'count', unit: 'B' }],
    ['firstFrameMs', { kind: 'timing', unit: 'ms' }],
    ['longestTaskMs', { kind: 'timing', unit: 'ms' }],
    ['heapBytes', { kind: 'memory', unit: 'B' }],
    ['heapUsedBytes', { kind: 'reported', unit: 'B' }],
    ['heapBackingBytes', { kind: 'reported', unit: 'B' }],
    ['gpuBytes', { kind: 'memory', unit: 'B' }],
    ['drawCalls', { kind: 'count', unit: '' }],
    ['allocBytesPerFrame', { kind: 'reported', unit: 'B' }],
    ['slow.firstFrameMs', { kind: 'timing', unit: 'ms' }],
    ['body.export.bytes', { kind: 'count', unit: 'B' }],
    ['body.slow.firstFrameMs', { kind: 'timing', unit: 'ms' }],
  ]);
}

/** The two exported builds: the render scene's, and the same scene's with one box that falls. */
interface PlayerSubject {
  readonly out: string;
  readonly body: string;
}

function decodeSubject(value: unknown): PlayerSubject {
  if (!isRecord(value)) throw new Error('not a subject');
  return { out: stringAt(value, 'out'), body: stringAt(value, 'body') };
}

export async function playerScenario(context: ScenarioContext): Promise<ScenarioResult> {
  const subject = await prepared(
    context,
    'S7',
    async (folder) => {
      const subject = { out: join(folder, 'export'), body: join(folder, 'export-body') };
      await exportProject(context.repo, await writeRenderProject(folder), subject.out);
      await exportProject(context.repo, await writeBodyProject(folder), subject.body);
      return subject;
    },
    decodeSubject,
  );
  try {
    const chunks = await chunkTable([join(context.repo, 'apps/player/dist/player'), join(context.repo, 'apps/player/dist-device')], CHUNKS);
    const fixed: Record<string, number> = {
      'export.bytes': await folderBytes(subject.out),
      'body.export.bytes': await folderBytes(subject.body),
    };
    for (const [name, sizes] of chunks) {
      fixed[`chunk.${name}.bytes`] = sizes.bytes;
      fixed[`chunk.${name}.gzipBytes`] = sizes.gzipBytes;
    }

    await warmFiles(subject.out);
    const server = await serveFolder(subject.out);
    const slow = await serveFolder(subject.out, { gzip: true });
    const slowBody = await serveFolder(subject.body, { gzip: true });
    try {
      const launches: Record<string, number>[] = [];
      const windows: Record<string, number>[] = [];
      let notes: string[] = [];
      for (let n = 1; n <= context.launches; n += 1) {
        const reading = await measureBuild(context, server.url, `S7-${n}`, { allocations: true });
        launches.push({
          ...fixed,
          ...reading.metrics,
          'slow.firstFrameMs': await slowFirstFrame(context, slow.url, `S7-${n}`),
          'body.slow.firstFrameMs': await slowFirstFrame(context, slowBody.url, `S7-${n} with a body`),
        });
        windows.push(reading.window);
        if (n === 1) notes = reading.notes;
      }
      return { metrics: metricsOf(metricTable(chunks.keys()), launches), window: oneWindow('S7', windows), notes };
    } finally {
      await Promise.all([server, slow, slowBody].map((each) => each.close()));
    }
  } finally {
    await finished(context, 'S7');
  }
}
