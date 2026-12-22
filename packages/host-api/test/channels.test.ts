import type { Decoded } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { CHANNELS, EVENTS, type Call, type Calls, type Channel, type ChannelsOf, type HostCalls } from '../src/index';
import { samples, type SamplesOf } from './samples';

/*
 * Every channel's decoders, on one sample each: what the window sends and what
 * the host answers decode to themselves, and a value that is not one is
 * refused where it sits. The samples are typed by the call tables, so a call
 * without one does not compile, and this walks them all.
 */

type Visit = <A extends readonly unknown[], R>(channel: Channel<A, R>, sample: Call<A, R>) => void;

function keysOf<T extends object>(record: T): (keyof T)[] {
  return Object.keys(record).filter((key): key is Extract<keyof T, string> => Object.hasOwn(record, key));
}

function eachChannel(visit: Visit): void {
  for (const group of keysOf(CHANNELS)) eachOfGroup(group, visit);
}

function eachOfGroup<G extends keyof HostCalls>(group: G, visit: Visit): void {
  const channels: ChannelsOf<HostCalls[G]> = CHANNELS[group];
  const own: SamplesOf<HostCalls[G]> = samples[group];
  for (const member of keysOf(channels)) eachMember(channels, own, member, visit);
}

function eachMember<C extends Calls, K extends keyof C>(channels: ChannelsOf<C>, own: SamplesOf<C>, member: K, visit: Visit): void {
  visit(channels[member], own[member]);
}

function faults<T>(decoded: Decoded<T>): string[] {
  return decoded.ok ? [] : decoded.diagnostics.map((fault) => `${fault.path.join('.')}: ${fault.message}`);
}

const WRONG = Symbol('wrong');

describe('every channel', () => {
  it('has a name of its own', () => {
    const names: string[] = [];
    eachChannel((channel) => names.push(channel.name));
    expect(names.length).toBeGreaterThan(50);
    expect(new Set(names).size).toBe(names.length);
  });

  it('decodes its sample\'s arguments and reply to themselves, as they cross', () => {
    eachChannel((channel, sample) => {
      expect(channel.args(structuredClone(sample.args)), channel.name).toEqual({ ok: true, value: sample.args });
      expect(channel.reply(structuredClone(sample.reply), []), channel.name).toEqual({ ok: true, value: sample.reply });
    });
  });

  it('refuses arguments of another count, and a first argument that is none, at its index', () => {
    eachChannel((channel, sample) => {
      const count = sample.args.length;
      expect(faults(channel.args([...sample.args, 'extra'])), channel.name).toContain(
        `: expected ${count} argument${count === 1 ? '' : 's'}, found ${count + 1}`,
      );
      if (count === 0) return;
      const [, ...rest] = sample.args;
      const refused = faults(channel.args([WRONG, ...rest]));
      expect(refused.length, channel.name).toBeGreaterThan(0);
      expect(refused.every((fault) => fault.startsWith('[0]')), `${channel.name}: ${refused.join('; ')}`).toBe(true);
    });
  });

  it('refuses a reply that is none', () => {
    eachChannel((channel) => {
      expect(faults(channel.reply(WRONG, [])).length, channel.name).toBe(1);
    });
  });
});

describe('a reply missing a field', () => {
  it('is refused at the field', () => {
    const { sceneJson: _gone, ...opened } = samples.project.open.reply;
    expect(faults(CHANNELS.project.open.reply(opened, []))).toEqual(['sceneJson: is missing']);

    const { scene: _scene, ...contents } = samples.project.createScene.reply;
    expect(faults(CHANNELS.project.createScene.reply(contents, []))).toEqual(['scene: is missing']);

    const { devices: _devices, ...status } = samples.devices.status.reply;
    expect(faults(CHANNELS.devices.status.reply(status, []))).toEqual(['devices: is missing']);

    const result = samples.build.export.reply;
    const { assets: _assets, ...size } = result.size;
    expect(faults(CHANNELS.build.export.reply({ ...result, size }, []))).toEqual(['size.assets: is missing']);
  });
});

describe('an argument out of its rule', () => {
  it('is refused at its index and its path', () => {
    expect(faults(CHANNELS.project.readScene.args([42]))).toEqual(['[0]: expected a string, found 42']);
    expect(faults(CHANNELS.project.open.args([3]))).toEqual(['[0]: expected a scene id or null, found 3']);
    expect(faults(CHANNELS.assets.createDocument.args(['prefab', 'Crate', '{}', '']))).toEqual(['[3]: expected an asset id, found ""']);
    expect(faults(CHANNELS.devices.restart.args(['../x']))).toEqual(['[0]: expected a device id, found "../x"']);
  });
});

describe('a project\'s folder', () => {
  /*
   * Named only to open or make a project. Every other call is about the project
   * the main process holds: a window that could name a folder there, or a script
   * running in it, would have the main read or write any project on the disk.
   */
  it('is no argument of a call on the open project', () => {
    expect(CHANNELS.project.open.args([null])).toEqual({ ok: true, value: [null] });
    expect(faults(CHANNELS.project.open.args(['/projects/Samples', null]))).toEqual([': expected 1 argument, found 2']);
    expect(faults(CHANNELS.project.saveScene.args([{ projectPath: '/projects/Samples', scenePath: 'a', contents: '{}' }]))).toEqual([
      ': expected 2 arguments, found 1',
      expect.stringContaining('[0]: expected a string'),
      expect.stringContaining('[1]: expected a string'),
    ]);
  });
});

describe('the events', () => {
  it('decode what the host sends, and refuse what it should not', () => {
    expect(EVENTS.setDirty.decode(true, [])).toEqual({ ok: true, value: true });
    expect(faults(EVENTS.setDirty.decode('yes', []))).toEqual([': expected true or false, found "yes"']);
    expect(EVENTS.projectChanged.decode(structuredClone(samples.project.deleteScene.reply), []).ok).toBe(true);
    const { manifest, documents } = samples.assets.list.reply;
    const delta = { number: 2, entries: manifest.assets, removed: [], folders: null, refused: manifest.refused, documents, reloaded: [] };
    expect(EVENTS.assetsChanged.decode(structuredClone(delta), [])).toEqual({ ok: true, value: delta });
    expect(faults(EVENTS.assetsChanged.decode({ ...delta, removed: 'all' }, []))).toEqual([expect.stringContaining('removed: expected a list')]);
    expect(EVENTS.devicesChanged.decode(structuredClone(samples.devices.status.reply), []).ok).toBe(true);
    expect(EVENTS.buildProgress.decode({ fraction: 0.5, step: 'Scenes' }, []).ok).toBe(true);
    expect(faults(EVENTS.devicesLog.decode({}, [])).length).toBe(5);
    expect(EVENTS.settingsChanged.decode({ 'editor.snap.move': 0.25 }, []).ok).toBe(true);
    expect(faults(EVENTS.settingsChanged.decode({ 'editor.snap.move': Number.NaN }, []))).toEqual([
      'editor.snap.move: expected a JSON value, found NaN',
    ]);
    expect(EVENTS.appDataRefused.decode({ file: 'layouts.json', message: 'layouts.json\nversion: …' }, []).ok).toBe(true);
    expect(faults(EVENTS.appDataRefused.decode({ file: 'layouts.json' }, []))).toEqual(['message: is missing']);
  });
});
