import { describe, expect, it } from 'vitest';
import { Registry } from '../src/Registry';
import { activateCore } from '../src/activate';
import { componentAssets, createComponent, createComponentForEntity } from '../src/components';
import { unwrap } from '../src/decoded';
import { combineDisposables } from '../src/disposable';
import { fixedId } from '../src/ids';
import { createCoreRegistries } from '../src/registries';
import { createEntity } from '../src/scene/entity';
import type { ComponentDoc, ComponentType } from '../src/scene/schema';
import { decodeScene, serializeScene } from '../src/scene/serialization';
import { componentsOf } from '../src/scene/components';
import * as samples from '../../../test/samples/core';
import { sceneWith } from './fixtures';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
samples.activate(registries);

/*
 * The one registry every table of definitions is: component types, systems,
 * behaviours, importers. Here as a class, on entries of its own; what each
 * layer registers is its own test's.
 */
describe('Registry', () => {
  interface Widget {
    readonly id: string;
    readonly label: string;
  }
  const widget = (id: string, label = id): Widget => ({ id, label });

  it('refuses a second entry under an id, naming the kind and the id, and keeps the first', () => {
    const registry = new Registry<string, Widget>('widget');
    const first = widget('a', 'first');
    registry.register(first);

    expect(() => registry.register(widget('a', 'second'))).toThrow('The widget "a" is already registered.');
    expect(registry.get('a')).toBe(first);
  });

  it('answers the entry under an id, and nothing for an id it does not hold', () => {
    const registry = new Registry<string, Widget>('widget');
    const a = widget('a');
    registry.register(a);

    expect(registry.get('a')).toBe(a);
    expect(registry.get('b')).toBeUndefined();
  });

  it('lists in registration order, the same array until something changes', () => {
    const registry = new Registry<string, Widget>('widget');
    const b = widget('b');
    const a = widget('a');
    registry.register(b);
    const registration = registry.register(a);

    const listed = registry.values();
    expect(listed).toEqual([b, a]);
    expect(registry.values()).toBe(listed);

    registry.register(widget('c'));
    const relisted = registry.values();
    expect(relisted).not.toBe(listed);
    expect(relisted.map(({ id }) => id)).toEqual(['b', 'a', 'c']);

    registration.dispose();
    expect(registry.values()).not.toBe(relisted);
    expect(registry.values().map(({ id }) => id)).toEqual(['b', 'c']);
  });

  it('lists by the order its entries declare, where it is told one: equal ranks as registered, one array until a change', () => {
    const registry = new Registry<string, { readonly id: string; readonly order: number }>('widget', ({ order }) => order);
    registry.register({ id: 'last', order: 30 });
    registry.register({ id: 'b', order: 10 });
    registry.register({ id: 'a', order: 10 });
    const late = registry.register({ id: 'between', order: 20 });

    const listed = registry.values();
    expect(listed.map(({ id }) => id)).toEqual(['b', 'a', 'between', 'last']);
    expect(registry.values()).toBe(listed);

    late.dispose();
    expect(registry.values().map(({ id }) => id)).toEqual(['b', 'a', 'last']);
  });

  it('removes an entry when its registration is disposed, and a second disposal does nothing', () => {
    const registry = new Registry<string, Widget>('widget');
    registry.register(widget('b'));
    const registration = registry.register(widget('a'));

    registration.dispose();
    expect(registry.get('a')).toBeUndefined();
    const listed = registry.values();
    registration.dispose();
    expect(registry.values()).toBe(listed);
    expect(listed.map(({ id }) => id)).toEqual(['b']);
  });

  it('registers an id again once its registration is disposed', () => {
    const registry = new Registry<string, Widget>('widget');
    registry.register(widget('a', 'first')).dispose();
    const second = widget('a', 'second');

    expect(() => registry.register(second)).not.toThrow();
    expect(registry.get('a')).toBe(second);
  });

  it('leaves a later registration of the id in place when a stale registration is disposed', () => {
    const registry = new Registry<string, Widget>('widget');
    const first = widget('a');
    const stale = registry.register(first);
    stale.dispose();
    // The same object again: what is removed is a registration, not whatever
    // happens to sit under its entry's id.
    registry.register(first);

    stale.dispose();
    expect(registry.get('a')).toBe(first);
  });
});

describe('combineDisposables', () => {
  it('disposes the last first, as a stack unwinds, and only once', () => {
    const disposed: string[] = [];
    const combined = combineDisposables(
      ['a', 'b', 'c'].map((name) => ({ dispose: () => disposed.push(name) })),
    );

    combined.dispose();
    combined.dispose();
    expect(disposed).toEqual(['c', 'b', 'a']);
  });

  it('disposes the list it was given, not what was added to that array later', () => {
    const disposed: string[] = [];
    const list = [{ dispose: () => disposed.push('a') }];
    const combined = combineDisposables(list);
    list.push({ dispose: () => disposed.push('b') });

    combined.dispose();
    expect(disposed).toEqual(['a']);
  });
});

describe('component registry', () => {
  it('creates a component of the type asked for', () => {
    for (const { id: type } of registries.components.values()) {
      const component = createComponent(registries, type);
      expect(component.type).toBe(type);
      expect(component.id).toMatch(/\S/);
    }
  });

  /*
   * The chain this replaced ended in one type's `create()`, so a component from
   * a plugin or a hand-edited file came back as a player controller with the
   * original's fields glued on — and the migration then wrote that to disk.
   */
  it('refuses a type it has never heard of', () => {
    expect(() => createComponent(registries, 'teleporter' as ComponentType)).toThrow(/Unknown component type/);
    expect(registries.components.get('teleporter' as ComponentType)).toBeUndefined();
  });

  /*
   * Nothing registers by being imported: a type is known to the registries a
   * root activated, and to no others. A built-in type is no exception, and
   * registries nobody activated answer for it what they answer for a plugin's.
   */
  it('treats a type the registries do not hold as unknown, whoever defines it', () => {
    const empty = createCoreRegistries();
    const beacon = samples.beaconType.create();

    expect(() => createComponent(empty, 'sample.beacon')).toThrow(/Unknown component type/);
    expect(empty.components.get(beacon.type)).toBeUndefined();
    expect(componentAssets(empty, beacon)).toEqual([]);
  });

  it('gives two components of a type distinct ids', () => {
    expect(createComponent(registries, 'sample.beacon').id).not.toBe(createComponent(registries, 'sample.beacon').id);
  });
});

describe('a stored component', () => {
  it('is refused when written before a field of its type existed, naming the field', () => {
    const { heading: _heading, ...older } = samples.beaconType.create();
    const decoded = samples.beaconType.decode(older, []);
    expect(decoded.ok ? [] : decoded.diagnostics.map(({ code, path }) => `${code} ${path.join('.')}`)).toEqual([
      'field.missing heading',
    ]);
  });

  /*
   * Reading an unknown type against a type we do not have would invent a shape,
   * and the next save would write that invention over the author's data. A field
   * is deprecated, never lost.
   */
  it('of a type no module here defines is kept apart, and written back as found', () => {
    const entity = createEntity('Thing', [samples.beaconType.create()]);
    // A type no module here defines cannot be filed by `putComponent`: it
    // arrives from a file's own table, so that is where this one is put.
    const file = JSON.parse(serializeScene(registries, sceneWith([entity])));
    const stored = { id: 'c2', type: 'teleporter', target: 'x' };
    file.components['teleporter'] = { [entity.entity.id]: { c2: stored } };
    file.componentVersions['teleporter'] = 1;

    const loaded = unwrap(decodeScene(registries, JSON.stringify(file)), 'Scene file');
    const [beacon] = componentsOf(registries, loaded, entity.entity.id);
    expect(beacon).toMatchObject({ type: 'sample.beacon', strength: expect.any(Number) });

    // Kept apart, since no type here claims it — and copied through byte for
    // byte, which is the rule that matters.
    expect(loaded.unknownComponents.get(fixedId('componentType', 'teleporter'))).toEqual({
      version: 1,
      components: new Map([[entity.entity.id, new Map([['c2', stored]])]]),
    });
    expect(JSON.parse(serializeScene(registries, loaded)).components['teleporter']).toEqual({
      [entity.entity.id]: { c2: stored },
    });
  });
});

describe('assets', () => {
  it('names the asset in each slot: a box\'s image, a relay\'s tuning and the signal its own values name', () => {
    const image = fixedId('asset', 'brick');
    const tuningId = fixedId('asset', 'slow');
    const signal = fixedId('asset', 'horn');

    expect(componentAssets(registries, { ...samples.boxType.create(), imageId: image })).toEqual([image]);
    const named = componentAssets(registries, { ...samples.relayType.create(), tuningId, tuning: samples.tuningOf(signal) });
    expect(named).toContain(tuningId);
    expect(named).toContain(signal);
  });

  it('names nothing for a type that points at no asset', () => {
    expect(componentAssets(registries, samples.eyeType.create())).toEqual([]);
  });

  it('names nothing for an unknown type rather than guessing', () => {
    const stored = { id: 'c1', type: 'teleporter', assetId: 'a1' } as unknown as ComponentDoc;
    expect(componentAssets(registries, stored)).toEqual([]);
  });
});

describe('createComponentForEntity', () => {
  it('shapes a relay from the beacon it joins', () => {
    const entity = createEntity('Tower', [{ ...samples.beaconType.create(), strength: 0.25 }]);
    const relay = createComponentForEntity(registries, 'sample.relay', entity.components);
    expect(relay).toMatchObject({ type: 'sample.relay', tuning: { gain: 0.25 } });
  });

  it('is the plain factory for every other type', () => {
    const entity = samples.boxEntity();
    expect(createComponentForEntity(registries, 'sample.beacon', entity.components).type).toBe('sample.beacon');
  });
});

/*
 * The facet the registry adds, and the reason it was worth writing.
 *
 * `audioSource` and `audioListener` were in the schema, in the defaults, in the
 * inspector and in reference extraction — and nothing played a sound. The
 * components were editable and did nothing. Eight separate files cannot show
 * that; a value can. A type that says it has a runtime and has none is caught by
 * `componentRegistration.test.ts`, over every module on disk.
 */
describe('types with no runtime', () => {
  it('is empty: every authorable component builds something', () => {
    expect(registries.components.values().filter(({ runtime }) => !runtime)).toEqual([]);
  });
});

describe('the kernel’s activation', () => {
  it('takes all it registered out again once disposed', () => {
    const own = createCoreRegistries();
    activateCore(own).dispose();
    expect(Object.entries(own).filter(([, registry]) => registry.values().length > 0).map(([name]) => name)).toEqual([]);
  });
});
