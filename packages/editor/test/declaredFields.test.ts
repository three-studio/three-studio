import {
  assertDefined,
  createEmptyScene,
  createEntity,
  fixedId,
  textureKind,
  type AssetEntry,
  type AssetId,
  type EntityId,
  type FieldDef,
} from '@three-studio/core';
import type { ScriptProperties } from '@three-studio/runtime';
import { beforeEach, describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import { assetChoices, declaredControl, entityChoices, specFor } from '../src/inspector/declaredFields';
import type { FieldSpec } from '../src/inspector/fields';
import { paneEntriesFor } from '../src/inspector/panes';
import { sampledRegistries } from './registries';
import { testServices } from './services';

const registries = sampledRegistries();
const services = testServices({ registries });

/*
 * The one adapter, exercised by both producers.
 *
 * A script's declared properties and an importer's declared settings used to be
 * two vocabularies with an adapter each, and only one of the two was ever
 * checked. What matters here is that every variant a script may declare still
 * binds to the control it bound to before, since that is what "the eight
 * variants edit as they did" means once the switch that produced them is gone.
 */

/** A script declaring every variant, as `Behaviour.properties` would. */
const EVERY_VARIANT: ScriptProperties = {
  speed: { type: 'number', default: 5, min: 0, max: 20, step: 0.5 },
  enabled: { type: 'boolean', default: true },
  title: { type: 'string', default: 'Crate' },
  tint: { type: 'color', default: '#ff0000' },
  offset: { type: 'vec3', default: [1, 2, 3] },
  mode: { type: 'enum', options: ['walk', 'run'], default: 'run' },
  target: { type: 'entity', label: 'Follow' },
  image: { type: 'asset', kind: 'texture' },
};

const CRATE = fixedId('asset', 'p1');
const BRICK = fixedId('asset', 't1');

const bind = (key: string, def: FieldDef = assertDefined(EVERY_VARIANT[key], key)) =>
  specFor({ ...def, key }, ['props', key]);

/** What the declared type alone says, which is what the binder asks it. */
const control = (key: string, def: FieldDef = assertDefined(EVERY_VARIANT[key], key)) => declaredControl(def);

const row = (fields: readonly FieldSpec[], label: string): FieldSpec => {
  const found = fields.find((field) => field.label === label);
  if (!found) throw new Error(`no field labelled ${label}`);
  return found;
};

beforeEach(() => {
  services.documents.load(createEmptyScene());
});

describe('a script property, whichever variant it is', () => {
  it('is labelled by its declaration, and by its key when it has none', () => {
    expect(bind('target').label).toBe('Follow');
    expect(bind('speed').label).toBe('speed');
  });

  it('writes into props under the declared key', () => {
    expect(bind('speed').path).toEqual(['props', 'speed']);
  });

  it('narrows a number with only the bounds that were declared', () => {
    expect(control('speed').params).toEqual({ min: 0, max: 20, step: 0.5 });
    expect(control('speed', { type: 'number' }).params).toEqual({});
  });

  it('coerces a number saved as something else, and falls back to the default', () => {
    const { toModel } = bind('speed');
    expect(toModel?.('7')).toBe(7);
    expect(toModel?.(undefined)).toBe(5);
    // Not a number and not convertible: the declared default beats NaN, which
    // Tweakpane would render as an empty text box.
    expect(toModel?.('nope')).toBe(5);
  });

  it('shows the declared default until the designer has set a value', () => {
    expect(bind('enabled').toModel?.(undefined)).toBe(true);
    expect(bind('title').toModel?.(undefined)).toBe('Crate');
    expect(bind('tint').toModel?.(undefined)).toBe('#ff0000');
    expect(bind('mode').toModel?.(undefined)).toBe('run');
    // No default declared: the type's zero, so the row still draws.
    expect(bind('enabled', { type: 'boolean' }).toModel?.(undefined)).toBe(false);
    expect(bind('mode', { type: 'enum', options: ['walk', 'run'] }).toModel?.(undefined)).toBe(
      'walk',
    );
  });

  it('offers an enum as label -> value, from either spelling', () => {
    expect(control('mode').params?.['options']).toEqual({ walk: 'walk', run: 'run' });
    const labelled = control('mode', {
      type: 'enum',
      options: [{ value: 'walk', label: 'Walking' }],
    });
    expect(labelled.params?.['options']).toEqual({ Walking: 'walk' });
  });

  it('converts a vec3 both ways, because the document stores a tuple', () => {
    const spec = bind('offset');
    expect(spec.toModel?.(undefined)).toEqual({ x: 1, y: 2, z: 3 });
    expect(spec.toModel?.([4, 5, 6])).toEqual({ x: 4, y: 5, z: 6 });
    expect(spec.fromModel?.({ x: 4, y: 5, z: 6 })).toEqual([4, 5, 6]);
  });

  it('lists the entities in the scene, plus the empty choice', () => {
    const crate = samples.boxEntity('Crate');
    const scene = createEmptyScene();
    scene.entities.set(crate.entity.id, crate.entity);
    expect(control('target').optionsProvider?.(scene)).toEqual({ None: '', Crate: crate.entity.id });
    expect(bind('target').toModel?.(undefined)).toBe('');
  });

  it('tells apart entities that share a name', () => {
    const scene = createEmptyScene();
    const add = (name: string, parent: EntityId | null = null): EntityId => {
      const { entity } = createEntity(name);
      entity.parent = parent;
      scene.entities.set(entity.id, entity);
      if (parent) assertDefined(scene.entities.get(parent), 'the parent').children.push(entity.id);
      return entity.id;
    };
    const cart = add('Cart');
    const chassis = add('Chassis', cart);
    const wheel = add('Wheel', cart);
    const spare = add('Wheel', cart);
    const second = add('Cart (1)');
    const secondChassis = add('Chassis', second);
    const crate = add('Crate');

    expect(entityChoices(scene)).toEqual({
      Cart: cart,
      'Cart / Chassis': chassis,
      'Cart / Wheel': wheel,
      'Cart / Wheel 2': spare,
      'Cart (1)': second,
      'Cart (1) / Chassis': secondChassis,
      Crate: crate,
    });
  });

  it('lists only the assets of the kind the script asked for', () => {
    const asset = (id: AssetId, name: string, kind: AssetEntry['kind']): AssetEntry => ({
      id,
      name,
      kind,
      path: `assets/${name}`,
      folder: '',
      sizeBytes: 0,
      modifiedAt: 0,
      importedAt: 0,
      hash: '',
      importedPath: null,
      settings: textureKind.create(),
    });
    const assets = [asset(CRATE, 'Crate', 'prefab'), asset(BRICK, 'Brick', 'texture')];

    // The project's assets are the window's, so the row's choices come from
    // the script pane, which reads them; the control itself lists none.
    expect(control('image').optionsProvider).toBeUndefined();
    expect(assetChoices(assets, 'texture')).toEqual({ None: '', Brick: BRICK });
    expect(assetChoices(assets, undefined)).toEqual({
      None: '',
      Crate: CRATE,
      Brick: BRICK,
    });
  });
});

describe('a component pane declares in the same words', () => {
  /** The rows of a box, of a beacon and of an eye, as their panes derive them. */
  const ROWS = [samples.boxType, samples.beaconType, samples.eyeType]
    .flatMap((type) => paneEntriesFor(registries, services, type.create()).entries)
    .filter((entry): entry is FieldSpec => 'path' in entry);

  it('narrows a number without naming Tweakpane', () => {
    expect(declaredControl(row(ROWS, 'Period (s)')).params).toEqual({
      min: 0.1,
      max: 60,
      step: 0.1,
    });
  });

  it('spreads one set of bounds over every axis of a pad', () => {
    const { params, toModel, fromModel } = declaredControl(row(ROWS, 'Size'));
    const axis = { min: 0, step: 0.1 };
    expect(params).toEqual({ x: axis, y: axis, z: axis });
    expect(toModel?.([2, 3, 4])).toEqual({ x: 2, y: 3, z: 4 });
    expect(fromModel?.({ x: 2, y: 3, z: 4 })).toEqual([2, 3, 4]);

    const flat = declaredControl({ type: 'vec2', label: 'Tiling', step: 0.1 });
    expect(flat.params).toEqual({ x: { step: 0.1 }, y: { step: 0.1 } });
    expect(flat.toModel?.([2, 3])).toEqual({ x: 2, y: 3 });
    expect(flat.fromModel?.({ x: 2, y: 3 })).toEqual([2, 3]);
  });

  it('leaves a row that has nothing to add alone, for Tweakpane to read the value', () => {
    // A colour, a checkbox and a text field all come from the bound value. A
    // declared type would be a restatement of what the document already says.
    expect(declaredControl(row(ROWS, 'Color'))).toEqual({});
    expect(declaredControl(row(ROWS, 'Main'))).toEqual({});
  });

  it('does not fill a missing component value the way it fills a script one', () => {
    // The belt in `PaneBinder`: a field the document has no value for is
    // skipped and said out loud, rather than shown as a zero that would be
    // written back on the first drag.
    expect(declaredControl(row(ROWS, 'Strength')).toModel).toBeUndefined();
    expect(bind('speed').toModel?.(undefined)).toBe(5);
  });
});
