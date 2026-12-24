import { describe, expect, it } from 'vitest';
import {
  SCENE_FORMAT_VERSION,
  Registry,
  combineDisposables,
  componentAssets,
  conformPhysicsMaterial,
  createComponent,
  createComponentForEntity,
  createCoreRegistries,
  createEntity,
  createEnvironment,
  createLight,
  createMeshComponent,
  createMeshEntity,
  createPhysicsMaterial,
  rigidbodyType,
  decodeScene,
  fixedId,
  lightType,
  serializeScene,
  typesWithoutRuntime,
  type ComponentDoc,
  type ComponentType,
  type SceneDoc,
  unwrap,
} from '../src/index';
import { componentsOf, setComponentsOf } from '../src/scene/components';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();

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
   * The chain this replaced ended in `playerControllerType.create()`, so a component
   * from a plugin or a hand-edited file came back as a player controller with the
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
  it('treats a type the registries do not hold as unknown, though the kernel defines it', () => {
    const empty = createCoreRegistries();
    const light = createLight('point');

    expect(() => createComponent(empty, 'light')).toThrow(/Unknown component type/);
    expect(empty.components.get(light.type)).toBeUndefined();
    expect(componentAssets(empty, light)).toEqual([]);
  });

  it('gives two components of a type distinct ids', () => {
    expect(createComponent(registries, 'light').id).not.toBe(createComponent(registries, 'light').id);
  });
});

describe('a stored component', () => {
  it('is refused when written before a field of its type existed, naming the field', () => {
    const { intensity: _intensity, ...older } = createLight('point');
    const decoded = lightType.decode(older, []);
    expect(decoded.ok ? [] : decoded.diagnostics.map(({ code, path }) => `${code} ${path.join('.')}`)).toEqual([
      'field.missing intensity',
    ]);
  });

  it('reads a material naming a rule this build does not know as Average', () => {
    for (const rule of ['sum', 'constructor']) {
      const stored = { friction: 0.3, frictionCombine: rule, restitutionCombine: rule };
      expect(conformPhysicsMaterial(stored)).toEqual({ ...createPhysicsMaterial(), friction: 0.3 });
    }
  });

  /*
   * Reading an unknown type against a type we do not have would invent a shape,
   * and the next save would write that invention over the author's data. A field
   * is deprecated, never lost.
   */
  it('of a type no module here defines is kept apart, and written back as found', () => {
    const entity = createEntity('Thing', [createLight('point')]);
    const scene: SceneDoc = {
      version: SCENE_FORMAT_VERSION,
      id: fixedId('scene', 's1'),
      name: 'Main',
      entities: new Map([[entity.entity.id, entity.entity]]),
      components: new Map(),
      unknownComponents: new Map(),
      rootOrder: [entity.entity.id],
      environment: createEnvironment(),
    };
    setComponentsOf(scene, entity.entity.id, entity.components);
    // A type no module here defines cannot be filed by `putComponent`: it
    // arrives from a file's own table, so that is where this one is put.
    const file = JSON.parse(serializeScene(registries, scene));
    const stored = { id: 'c2', type: 'teleporter', target: 'x' };
    file.components['teleporter'] = { [entity.entity.id]: { c2: stored } };
    file.componentVersions['teleporter'] = 1;

    const loaded = unwrap(decodeScene(registries, JSON.stringify(file)), 'Scene file');
    const [light] = componentsOf(registries, loaded, entity.entity.id);
    expect(light).toMatchObject({ type: 'light', intensity: expect.any(Number) });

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
  it('names the material and every texture slot of a mesh', () => {
    const colour = fixedId('asset', 'tex-colour');
    const normal = fixedId('asset', 'tex-normal');
    const material = fixedId('asset', 'mat-1');
    const mesh = createMeshComponent('box');
    mesh.material.colorMap = colour;
    mesh.material.normalMap = normal;
    mesh.materialId = material;

    const named = componentAssets(registries, mesh);
    expect(named).toContain(material);
    expect(named).toContain(colour);
    expect(named).toContain(normal);
  });

  it('names nothing for a type that points at no asset', () => {
    expect(componentAssets(registries, rigidbodyType.create())).toEqual([]);
  });

  it('names nothing for an unknown type rather than guessing', () => {
    const stored = { id: 'c1', type: 'teleporter', assetId: 'a1' } as unknown as ComponentDoc;
    expect(componentAssets(registries, stored)).toEqual([]);
  });
});

describe('createComponentForEntity', () => {
  it('shapes a collider from the mesh it joins', () => {
    const entity = createMeshEntity('sphere');
    const collider = createComponentForEntity(registries, 'collider', entity.components);
    expect(collider).toMatchObject({ shape: { kind: 'sphere', radius: 0.5 } });
  });

  it('is the plain factory for every other type', () => {
    const entity = createMeshEntity('box');
    expect(createComponentForEntity(registries, 'light', entity.components).type).toBe('light');
  });
});

/*
 * The facet the registry adds, and the reason it was worth writing.
 *
 * `audioSource` and `audioListener` were in the schema, in the defaults, in the
 * inspector and in reference extraction — and nothing played a sound. The
 * components were editable and did nothing. Eight separate files cannot show
 * that; a value can, and this test is what makes the list impossible to grow
 * quietly: a type added with no system either arrives here or arrives claiming a
 * system it does not have, and `componentCoverage.test.ts` catches that.
 *
 * Audio was that gap, and it is closed: both types now build a voice
 * through a behaviour of their own. The list is empty, and the test stays — it is
 * what will name the next type someone adds to the schema and forgets to give a
 * runtime, which is the failure this whole registry exists to make visible.
 */
describe('types with no runtime', () => {
  it('is empty: every authorable component builds something', () => {
    expect([...typesWithoutRuntime(registries)].sort()).toEqual([]);
  });
});
