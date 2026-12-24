import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { componentAssets, componentsOf, decodeScene, unwrap } from '@three-studio/core';
import { openProject } from '@three-studio/project';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { everythingMeasured, type Measured } from '../../../test/bench/measured';
import { writeModulesProject } from '../generate/modules';
import { builtInRegistries, projectHost } from '../registries';
import { weighScripts, weightsOf } from '../report/weights';
import { decodeModulesSubject, moduleMetrics, scriptSecondsOf } from '../scenarios/modules';

const measured = await everythingMeasured();

describe('on disk', () => {
  let folder = '';
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'perf-modules-'));
  });
  afterAll(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  describe('a weight', () => {
    it('is what a source wrote in the bundles, as their maps say', async () => {
      const out = join(folder, 'out');
      await mkdir(out);
      // `abc` from the first source and `de` from the second, then a line of the first alone.
      await writeFile(join(out, 'main.js'), 'abcde\nfghi');
      await writeFile(
        join(out, 'main.js.map'),
        JSON.stringify({ version: 3, sources: ['../src/a.ts', '../lib/b.js'], names: [], mappings: 'AAAA,GCAA;ADCA' }),
      );
      await writeFile(join(out, 'style.css'), 'body {}');

      expect(await weighScripts(folder, out)).toEqual(
        new Map([
          ['src/a.ts', 7],
          ['lib/b.js', 2],
        ]),
      );
    });

    it('names a package the same from either tree of an A/B, the other’s `node_modules` being a link to this one’s', async () => {
      const tree = join(folder, 'tree');
      const out = join(tree, 'out');
      await mkdir(out, { recursive: true });
      await writeFile(join(out, 'main.js'), 'abc');
      await writeFile(
        join(out, 'main.js.map'),
        JSON.stringify({ version: 3, sources: ['../../node_modules/player/index.js'], names: [], mappings: 'AAAA' }),
      );

      expect(await weighScripts(tree, out)).toEqual(new Map([['node_modules/player/index.js', 3]]));
    });

    it('goes to the feature that owns the source, and to the kernel when none does, three’s own aside', () => {
      const features = [
        { id: 'base', sources: [] },
        { id: 'sound', sources: ['src/sound', 'node_modules/player'] },
        { id: 'light', sources: ['src/light.ts'] },
      ];
      const weights = weightsOf(
        new Map([
          ['src/sound/mix.ts', 5],
          ['node_modules/player/index.js', 100],
          ['node_modules/player-extra/index.js', 3],
          ['src/light.ts', 7],
          ['src/lightning.ts', 11],
          ['node_modules/three/build/three.core.js', 1000],
          ['', 2],
        ]),
        features,
      );
      expect(weights).toEqual(new Map([['base', 16], ['sound', 105], ['light', 7]]));
    });
  });

  describe('the modules project', () => {
    it('holds a scene per bench, which opens with every entity and file it was written with', { timeout: 30_000 }, async () => {
      const small = measured.map(
        (feature): Measured => ({
          ...feature,
          ...(feature.bench && { bench: { ...feature.bench, count: { node: 1, app: Math.min(feature.bench.count.app, 2) } } }),
        }),
      );
      const { path, scenes } = await writeModulesProject(folder, small);
      expect(scenes.map(({ id }) => id)).toEqual(small.filter(({ bench, environment }) => bench ?? environment).map(({ id }) => id));

      const registries = builtInRegistries();
      const project = await openProject(projectHost(), path);
      const assets = new Set((await project.listAssets()).manifest.assets.map(({ id }) => id));
      for (const { id, sceneId, stays, units } of scenes) {
        const scene = unwrap(decodeScene(registries, (await project.load(sceneId)).sceneJson), id);
        expect(scene.entities.size, id).toBe(stays.length + units);
        expect(stays.every((entity) => scene.entities.has(entity)), id).toBe(true);
        const components = [...scene.entities.keys()].flatMap((entity) => componentsOf(registries, scene, entity));
        const named = components.flatMap((component) => componentAssets(registries, component)).filter((asset) => asset !== null);
        expect(named.filter((asset) => !assets.has(asset)), `${id} names files it was not written with`).toEqual([]);
        const files = small.find((feature) => feature.id === id)?.bench?.files?.() ?? [];
        expect(new Set(named).size, id).toBe(files.length);
      }
    });
  });
});

describe('scenario 8’s metrics', () => {
  it('weigh every feature, read a frame of those with a scene, and what is given back of those with units', () => {
    const names = (id: string): string[] =>
      [...moduleMetrics(measured).keys()].filter((name) => name.startsWith(`modules.${id}.`)).map((name) => name.slice(`modules.${id}.`.length));
    const weights = ['player.bytes', 'window.bytes'];
    const frame = ['start.firstFrameMs', 'edit.frameMs', 'play.frameMs', 'play.scriptMs', 'drawCalls', 'heapBytes', 'gpuBytes', 'allocBytesPerFrame'];
    expect(names('devices')).toEqual(weights);
    expect(names('base')).toEqual([...weights, ...frame]);
    expect(names('environment')).toEqual([...weights, ...frame]);
    expect(names('physics')).toEqual([...weights, ...frame, 'givenBack.ms', 'givenBack.heapBytes', 'givenBack.gpuBytes']);
  });

  it('judge the time a removal takes when it is long enough to be read', () => {
    const metrics = moduleMetrics(measured);
    expect(metrics.get('modules.physics.givenBack.ms')?.kind).toBe('timing');
    expect(metrics.get('modules.water.givenBack.ms')?.kind).toBe('reported');
  });

  it('read the script time the page’s own counters say', () => {
    const reply = { metrics: [{ name: 'Timestamp', value: 12.5 }, { name: 'ScriptDuration', value: 1.25 }] };
    expect(scriptSecondsOf(reply)).toBe(1.25);
    expect(() => scriptSecondsOf({ metrics: [] })).toThrow(/ScriptDuration/);
  });
});

describe('scenario 8’s subject, kept between launches', () => {
  it('reads back its scenes, and refuses one that names none', () => {
    const scene = { id: 'sparks', sceneId: 'scene-1', stays: ['box', 'sun'], units: 100 };
    const subject = { project: '/tmp/Modules', player: '/tmp/player', scenes: [scene] };
    expect(decodeModulesSubject(JSON.parse(JSON.stringify(subject)))).toEqual(subject);
    expect(() => decodeModulesSubject({ ...subject, scenes: [{ ...scene, sceneId: '' }] })).toThrow(/sceneId/);
  });
});
