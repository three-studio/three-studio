import { describe, expect, expectTypeOf, it } from 'vitest';
import { planFields, planValue, type FieldValue, type Schema, type SchemaField } from '../src/fieldSchema';
import { fixedId } from '../src/ids';
import { schemaTypeText } from '../src/schemaTypes';

/*
 * A list: a JSON array of one field's values, decoded item by item. Its first
 * users are settings — the collision layers, the build profiles — whose rows
 * are drawers; the walks still go through it, so that a list of assets or
 * entities is counted and renamed like any field.
 */

const layer = {
  type: 'object',
  label: 'Layer',
  fields: {
    id: { type: 'string', label: 'Id', default: '' },
    name: { type: 'string', label: 'Name', default: '' },
    solid: { type: 'boolean', label: 'Solid', default: true },
    friction: { type: 'number', label: 'Friction', default: 0.5, shownWhen: { field: 'solid', equals: true } },
    ignores: { type: 'list', label: 'Ignores', item: { type: 'string', label: 'Layer', default: '' }, default: [] },
  },
} as const satisfies SchemaField;

const schema = {
  layers: { type: 'list', label: 'Layers', item: layer, default: [] },
  textures: { type: 'list', label: 'Textures', item: { type: 'asset', label: 'Texture', kind: 'texture' }, default: [] },
  targets: { type: 'list', label: 'Targets', item: { type: 'entity', label: 'Target' }, default: [] },
} as const satisfies Schema;

const plan = planFields(schema);
const ground = { id: 'ground', name: 'Ground', solid: true, friction: 1, ignores: [] };

describe('a list field', () => {
  it('decodes an array item by item', () => {
    const value = { layers: [ground, { ...ground, id: 'crates', ignores: ['ground'] }], textures: [], targets: [] };
    const decoded = plan.decode(value, []);
    expect(decoded).toEqual({ ok: true, value });
  });

  it('names each fault at its index, and a key that is no field of an item', () => {
    const decoded = plan.decode(
      { layers: [ground, { ...ground, name: 3 }, { ...ground, ignores: ['a', 4], colour: 'red' }], textures: {}, targets: [] },
      ['settings'],
    );
    expect(decoded.ok ? [] : decoded.diagnostics.map((fault) => fault.path.join('.'))).toEqual([
      'settings.layers.1.name',
      'settings.layers.2.ignores.1',
      'settings.layers.2.colour',
      'settings.textures',
    ]);
  });

  it('starts at its default, decoded at definition, and throws on one its item refuses', () => {
    expect(plan.defaults.layers).toEqual([]);
    expect(planValue({ type: 'list', label: 'Ids', item: { type: 'string', label: 'Id', default: '' }, default: ['a'] }).default).toEqual(['a']);
    expect(() =>
      planFields({ ids: { type: 'list', label: 'Ids', item: { type: 'string', label: 'Id', default: '' }, default: ['a', 2] } }),
    ).toThrow(/ids\.1: its default/);
  });

  it('lists the assets and entities its items name, and renames the entities', () => {
    const texture = fixedId('asset', 'brick');
    const [from, to] = [fixedId('entity', 'a'), fixedId('entity', 'b')];
    const value = { layers: [], textures: [texture, null], targets: [from, null] };
    expect(plan.assets(value)).toEqual([texture, null]);
    expect(plan.entities(value)).toEqual([from, null]);
    expect(plan.renameEntities(value, (id) => (id === from ? to : undefined)).targets).toEqual([to, null]);
  });

  it("lets an item's field be shown by one of the item's, or of what holds the list", () => {
    expect(() =>
      planFields({
        on: { type: 'boolean', label: 'On', default: true },
        items: {
          type: 'list',
          label: 'Items',
          default: [],
          item: { type: 'object', label: 'Item', fields: { size: { type: 'number', label: 'Size', default: 1, shownWhen: { field: 'on', equals: true } } } },
        },
      }),
    ).not.toThrow();
    expect(() =>
      planFields({
        items: {
          type: 'list',
          label: 'Items',
          default: [],
          item: { type: 'object', label: 'Item', fields: { size: { type: 'number', label: 'Size', default: 1, shownWhen: { field: 'gone', equals: true } } } },
        },
      }),
    ).toThrow(/items\[\]\.size: shown when "gone"/);
  });

  it('is typed as an array of its item, and written so for a script', () => {
    expectTypeOf<FieldValue<typeof layer>['ignores']>().toEqualTypeOf<string[]>();
    expectTypeOf(plan.defaults.layers).toEqualTypeOf<FieldValue<typeof layer>[]>();
    expect(schemaTypeText({ ids: schema.targets })).toBe(['{', '  readonly ids: readonly (string | null)[];', '}'].join('\n'));
  });
});
