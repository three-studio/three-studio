import type { AssetKind } from './assets/kind';
import { isRecord } from './conform';
import {
  checks,
  formatDiagnostics,
  invalid,
  missing,
  nullable,
  oneOf,
  shown,
  unexpected,
  type Check,
  type DecodePath,
  type Decoded,
  type Diagnostic,
} from './decoded';
import { isAssetId, isEntityId, type AssetId, type EntityId } from './ids';
import { sameData } from './sameData';
import type { Hex, Vec2, Vec3 } from './scene/primitives';

/*
 * A type's fields, written once.
 *
 * A component type used to be said five times: an interface, a factory, a
 * `fill` for the files written before a field existed, a list of the fields
 * that name an asset, and a pane. Five lists kept in step by hand, and the ones
 * that drifted shipped: a field missing from the factory reached three as
 * `undefined`, and a sprite missing from the asset list shipped in no build.
 *
 * A schema is the one list. The TypeScript type is inferred from it (`Infer`),
 * and `planFields` derives the rest: the defaults, a decoder for a stored
 * value, the assets and the entities a value names, and the renaming of those
 * entities when a copy is made. The Inspector derives the pane from the same
 * fields.
 *
 * The leaves are written in `FieldDef`'s words, the vocabulary a script and an
 * importer already declare theirs in, so there is one way to say "a number
 * between 0 and 1". Data is rarely flat, so a field may also hold an object of
 * fields, a union of such objects told apart by their `kind` — a collider's
 * shapes, a mesh's primitives — or data something else shapes and decodes, such
 * as a script's declared properties. A field must also say what `FieldDef`
 * leaves open, since a type's data has no other source: its label, and its
 * default.
 */

/** What a condition compares a field with: what a leaf can hold, and `null` for an empty slot. */
type ConditionValue = string | number | boolean | null;

/**
 * The value a field's row is shown under, read from another field: a radius
 * means nothing to a box. The value is stored either way, so that choosing the
 * sphere again brings its radius back.
 *
 * `field` names a field of the same object or of one around it, the nearest
 * first: a shadow's settings read their light's `castShadow`, a material's
 * strength its own map. Never a field inside a sibling: a row that hid on a
 * value the pane shows elsewhere would be a row nobody could explain.
 */
export type ShownWhen =
  | { readonly field: string; readonly equals: ConditionValue }
  | { readonly field: string; readonly oneOf: readonly ConditionValue[] }
  | { readonly field: string; readonly notEquals: ConditionValue };

/** What a field carries beside its kind: its row's label, and where and whether that row sits. */
interface FieldFacts {
  readonly label: string;
  /** A rule above this field's row, where one group of rows ends and the next begins. */
  readonly separatorBefore?: true;
  /** See `ShownWhen`. On an object or a union, it holds for each of its rows, with theirs. */
  readonly shownWhen?: ShownWhen;
  /**
   * `false`: the pane draws no row for it, though the value is stored and
   * decoded like any other — a mesh's primitive, chosen when the mesh is added
   * and never changed after. On a union, the selector alone goes, and the
   * active variant's rows stay.
   */
  readonly shown?: false;
  /**
   * Its value may change while the game runs: its row stays enabled in Play,
   * the running game takes the value at once, and the document does not move
   * until the tuned values are kept. On an object or a union, it holds for
   * each of its rows. Marked only where the running game takes a change: a
   * row that stayed enabled and changed nothing on screen would read as a bug.
   */
  readonly tunable?: true;
  /**
   * An asset kind's setting that only its file says, and no one chooses: how an
   * image stores light, how long a clip lasts. *Apply to All* copies a file's
   * settings onto the others of its format and leaves this one as each has it:
   * copied, a JPEG would be told it is an Ultra HDR image, and forty clips would
   * show the length of one.
   */
  readonly fromFile?: true;
}

/** What a numeric row offers. A stored value is not held to them. */
interface Bounds {
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
}

/**
 * An angle stored in radians — what three reads — and shown in degrees, what
 * a person types. Its bounds are written in degrees, as the row shows them;
 * its default in radians, as it is stored.
 */
type Angle = { readonly unit?: 'radians' };

/**
 * What an empty asset slot or entity field is called where "None" would
 * mislead: a joint with no body is joined to the World, a model with no
 * material keeps the one from its file.
 */
type EmptyChoice = { readonly emptyLabel?: string };

/** A union's variant: its name in the selector, and its fields beside `kind`. */
interface Variant {
  readonly label: string;
  readonly fields: Schema;
}

/** A union's variants, by the `kind` each is stored under. Their order is the selector's. */
interface Variants {
  readonly [kind: string]: Variant;
}

export type SchemaField = FieldFacts &
  (
    | ({ readonly type: 'number'; readonly default: number } & Bounds & Angle)
    | { readonly type: 'boolean'; readonly default: boolean }
    | { readonly type: 'string'; readonly default: string }
    | { readonly type: 'color'; readonly default: Hex }
    | ({ readonly type: 'vec2'; readonly default: Readonly<Vec2> } & Bounds)
    | ({ readonly type: 'vec3'; readonly default: Readonly<Vec3> } & Bounds & Angle)
    | {
        readonly type: 'enum';
        readonly default: string;
        readonly options: readonly { readonly value: string; readonly label: string }[];
      }
    /** An asset of one kind, or none: its default is `null`, since no project is known here. */
    | ({ readonly type: 'asset'; readonly kind: AssetKind } & EmptyChoice)
    /** Another entity of the scene, or none: its default is `null`, since no scene is known here. */
    | ({ readonly type: 'entity' } & EmptyChoice)
    /**
     * Fields of their own, stored as one object. Its default is its fields'.
     *
     * `linkedBy` names an asset field beside it whose asset fills it — a
     * mesh's material and its material asset. While that field names an asset
     * the project holds, the object's values are the asset's: its rows show
     * them, an edit writes the asset's file, a tune in Play tunes the asset.
     * The object keeps values of its own all the same, for when it is unlinked.
     */
    | { readonly type: 'object'; readonly fields: Schema; readonly linkedBy?: string }
    /**
     * One of several objects, told apart by the `kind` each is stored with:
     * `{ kind: 'sphere', radius: 0.5 }`. `default` names a variant, and the
     * value starts at that variant's defaults.
     */
    | { readonly type: 'union'; readonly default: string; readonly variants: Variants }
    /**
     * Data something else shapes — a script's declared properties, a prefab's
     * overrides — decoded by `decode`, and never drawn by derivation.
     * `candidates`: each string in it may name an asset or an entity, and only
     * the data's owner knows which, so each is counted where one answers to it
     * and renamed where it names a copied entity.
     */
    | {
        readonly type: 'custom';
        readonly default: unknown;
        decode(value: unknown, path: DecodePath): Decoded<unknown>;
        readonly candidates?: true;
        /**
         * A record whose every key is a value of its own, as a script's
         * properties are: an instance changes one, and follows its prefab for
         * the others.
         */
        readonly byName?: true;
      }
    /**
     * A JSON array of `item`'s values, decoded item by item, each fault at its
     * index. `default` is the list's; the item's own default is not read, since
     * what a new item holds is for whatever adds it to say. Never drawn by
     * derivation: an editor of a list is a drawer, which knows what an item is
     * called and how one is made.
     */
    | { readonly type: 'list'; readonly item: SchemaField; readonly default: readonly unknown[] }
  );

/** A type's fields by the key each is stored under. Their order is the order of the pane's rows. */
export interface Schema {
  readonly [key: string]: SchemaField;
}

/** The value of one variant: its `kind`, then its fields. */
type VariantValue<Name extends string, Fields extends Schema> = {
  -readonly [Key in 'kind' | keyof Fields]: Key extends 'kind'
    ? Name
    : Key extends keyof Fields
      ? FieldValue<Fields[Key]>
      : never;
};

/** The value one field holds. */
export type FieldValue<Field> = Field extends { readonly type: 'number' }
  ? number
  : Field extends { readonly type: 'boolean' }
    ? boolean
    : Field extends { readonly type: 'string' }
      ? string
      : Field extends { readonly type: 'color' }
        ? Hex
        : Field extends { readonly type: 'vec2' }
          ? Vec2
          : Field extends { readonly type: 'vec3' }
            ? Vec3
            : Field extends { readonly type: 'enum'; readonly options: readonly { readonly value: infer Value }[] }
              ? Value
              : Field extends { readonly type: 'asset' }
                ? AssetId | null
                : Field extends { readonly type: 'entity' }
                  ? EntityId | null
                  : Field extends { readonly type: 'object'; readonly fields: infer Fields extends Schema }
                    ? Infer<Fields>
                    : Field extends { readonly type: 'union'; readonly variants: infer V extends Variants }
                      ? { [Name in keyof V & string]: VariantValue<Name, V[Name]['fields']> }[keyof V & string]
                      : Field extends { readonly type: 'custom'; decode(value: unknown, path: DecodePath): Decoded<infer T> }
                        ? T
                        : Field extends { readonly type: 'list'; readonly item: infer Item }
                          ? FieldValue<Item>[]
                          : never;

/**
 * The value a schema describes. A schema written `as const` gives an `enum` the
 * union of its options and a union the union of its variants, where a plain
 * literal would give `string`.
 */
export type Infer<S extends Schema> = { -readonly [Key in keyof S]: FieldValue<S[Key]> };

/** The `kind`s of a union field's variants; `never` for any other field. */
type VariantName<Field> = Field extends { readonly type: 'union'; readonly variants: infer V } ? keyof V & string : never;

/** An object an asset fills, by the paths a value is read and written at: see `SchemaField`'s `object`. */
export interface LinkedObject {
  /** Where the object sits in a value: `['material']`. */
  readonly object: readonly string[];
  /** Where the asset field that fills it sits, beside it: `['materialId']`. */
  readonly by: readonly string[];
  /** The kind of asset that field names. */
  readonly kind: AssetKind;
  /** The object's label: what an edit of its asset is called, « Edit material Roughness ». */
  readonly label: string;
}

/** What `planFields` derives from a schema, once. */
export interface FieldPlan<S extends Schema> {
  /**
   * Each field at its default. One object for every reader: copy it before
   * handing it out as a new value.
   */
  readonly defaults: Infer<S>;
  /**
   * A stored value, checked field by field, through objects and the variant
   * its `kind` names. Strict: a missing field, a field of the wrong kind and a
   * key that is no field are each refused, and every fault is reported, not
   * the first alone. `path` is where `value` sits in what was read, which each
   * fault's path starts with.
   */
  decode(value: unknown, path: DecodePath): Decoded<Infer<S>>;
  /** What each asset field of a value holds, in the schema's order, the active variants' alone: an id, or `null`. */
  assets(value: Infer<S>): readonly (AssetId | null)[];
  /** What each entity field of a value holds, as `assets` reads asset fields. */
  entities(value: Infer<S>): readonly (EntityId | null)[];
  /** Every string of the value's `candidates` fields; see `SchemaField`'s `custom`. */
  candidates(value: Infer<S>): readonly string[];
  /**
   * The value with each entity it names replaced by `rename`'s answer, where
   * there is one: its entity fields, and the candidate strings equal to an id.
   * What a copy needs, for the references inside the copied set to name the
   * copies. `null` takes the entity out: a field names none, and what is held by
   * name goes. A value of its own, decoded again; the value itself where none of
   * them is renamed.
   */
  renameEntities(value: Infer<S>, rename: Rename): Infer<S>;
  /**
   * What `after` changes of `before`, by the path of each field,
   * `material.roughness`: what an instance of a prefab records. Through objects
   * and values held by name, down to what stands alone. A union is one value,
   * its `kind` and its fields together: half of a sphere is nothing to lay
   * over a box. A name gone from `after` is not said, no gesture taking one out.
   */
  changes(before: Infer<S>, after: Infer<S>): Readonly<Record<string, unknown>>;
  /** `value` with each of these fields in place of its own: what `decode` then judges, for a type may have lost one since. */
  withChanges(value: Infer<S>, changes: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>>;
  /** A union field's variant at its defaults, under its `kind`: what choosing it in the selector writes. A new value each time. */
  createVariant<K extends keyof S & string>(field: K, variant: VariantName<S[K]>): Infer<S>[K];
  /** The objects an asset fills, in the schema's order, through objects and every variant. */
  readonly links: readonly LinkedObject[];
}

/*
 * A schema as planned: the same tree, each leaf holding the check it is read
 * with, each object and union what its walks can skip. Built once per type, so
 * that decoding a scene's ten thousand components asks no question twice.
 */

/** What a field may name, for the walks that list or rename it. */
type Reference = 'asset' | 'entity';

/** What lies anywhere under an object or a union: the walks skip a branch that holds none of what they read. */
interface Holds {
  readonly asset: boolean;
  readonly entity: boolean;
  readonly candidates: boolean;
}

interface PlannedLeaf {
  readonly form: 'leaf';
  readonly check: Check<unknown>;
  readonly reference: Reference | null;
}

interface PlannedEntry {
  readonly key: string;
  readonly field: SchemaField;
  readonly node: Planned;
}

interface PlannedObject {
  readonly form: 'object';
  readonly entries: readonly PlannedEntry[];
  /** The entries by key, for reading a stored object in its own key order. */
  readonly byKey: ReadonlyMap<string, PlannedEntry>;
  /**
   * The entries that name an asset or an entity, or hold one that does: what
   * the walks that list them visit. The Hierarchy asks for every component's
   * assets each time the scene's structure changes, and a mesh's material is
   * twenty-six fields of which nine name one.
   */
  readonly naming: { readonly [R in Reference]: readonly PlannedEntry[] };
  readonly keys: ReadonlySet<string>;
  readonly holds: Holds;
  /**
   * Every key the object holds, a variant's `kind` first, each `null`: what a
   * decoded value is copied from and then filled in, so that it is made with
   * all its fields at once. Grown a computed key at a time instead, V8 turns an
   * object past about sixteen fields into a hash table, some 800 bytes more
   * each, held as long as the document: a mesh's material is twenty-six fields,
   * and a scene of 9 000 meshes held 7 MB more in the editor than when its file
   * was read whole. Read from JSON for the same reason: `JSON.parse` makes it
   * with every field in place.
   */
  readonly shape: Readonly<Record<string, unknown>>;
}

interface PlannedUnion {
  readonly form: 'union';
  readonly variants: ReadonlyMap<string, PlannedObject>;
  /** The variants' names, as a check: what a `kind` has to be. */
  readonly kinds: Check<string>;
  readonly holds: Holds;
}

interface PlannedCustom {
  readonly form: 'custom';
  decode(value: unknown, path: DecodePath): Decoded<unknown>;
  readonly candidates: boolean;
  readonly byName: boolean;
}

interface PlannedList {
  readonly form: 'list';
  readonly item: Planned;
  readonly holds: Holds;
}

type Planned = PlannedLeaf | PlannedObject | PlannedUnion | PlannedCustom | PlannedList;

function leaf(check: Check<unknown>, reference: Reference | null = null): PlannedLeaf {
  return { form: 'leaf', check, reference };
}

function holdsOf(nodes: readonly Planned[]): Holds {
  let asset = false;
  let entity = false;
  let candidates = false;
  for (const node of nodes) {
    if (node.form === 'leaf') {
      asset ||= node.reference === 'asset';
      entity ||= node.reference === 'entity';
    } else if (node.form === 'custom') {
      candidates ||= node.candidates;
    } else {
      asset ||= node.holds.asset;
      entity ||= node.holds.entity;
      candidates ||= node.holds.candidates;
    }
  }
  return { asset, entity, candidates };
}

function planObject(fields: Schema, variant = false): PlannedObject {
  const entries = Object.entries(fields).map(([key, field]) => ({ key, field, node: planField(field) }));
  const keys = [...(variant ? ['kind'] : []), ...entries.map((entry) => entry.key)];
  const shape: unknown = JSON.parse(JSON.stringify(Object.fromEntries(keys.map((key) => [key, null]))));
  return {
    form: 'object',
    entries,
    byKey: new Map(entries.map((entry) => [entry.key, entry])),
    naming: { asset: naming(entries, 'asset'), entity: naming(entries, 'entity') },
    keys: new Set(entries.map((entry) => entry.key)),
    holds: holdsOf(entries.map((entry) => entry.node)),
    shape: isRecord(shape) ? shape : {},
  };
}

/** The entries that name `reference`, or hold an object or a union that does. */
function naming(entries: readonly PlannedEntry[], reference: Reference): PlannedEntry[] {
  return entries.filter(({ node }) =>
    node.form === 'leaf' ? node.reference === reference : node.form !== 'custom' && node.holds[reference],
  );
}

function planField(field: SchemaField): Planned {
  switch (field.type) {
    case 'number':
    case 'boolean':
    case 'string':
    case 'color':
    case 'vec2':
    case 'vec3':
      return leaf(checks[field.type]);
    case 'enum':
      return leaf(oneOf(field.options.map((option) => option.value)));
    case 'asset':
      return leaf(nullable(checks.assetId), 'asset');
    case 'entity':
      return leaf(nullable(checks.entityId), 'entity');
    case 'object':
      return planObject(field.fields);
    case 'union': {
      const variants = new Map(
        Object.entries(field.variants).map(([kind, variant]) => [kind, planObject(variant.fields, true)]),
      );
      return { form: 'union', variants, kinds: oneOf([...variants.keys()]), holds: holdsOf([...variants.values()]) };
    }
    case 'custom':
      return { form: 'custom', decode: field.decode, candidates: field.candidates === true, byName: field.byName === true };
    case 'list': {
      const item = planField(field.item);
      return { form: 'list', item, holds: holdsOf([item]) };
    }
  }
}

// ---------------------------------------------------------------- decoding

function decodeNode(node: Planned, value: unknown, path: DecodePath, faults: Diagnostic[]): unknown {
  switch (node.form) {
    case 'leaf':
      if (node.check.is(value)) return value;
      faults.push(invalid(path, node.check.expected, value));
      return undefined;
    case 'object':
      return decodeObject(node, value, path, faults, null);
    case 'union': {
      if (!isRecord(value)) {
        faults.push(invalid(path, 'an object', value));
        return undefined;
      }
      const kind = Object.hasOwn(value, 'kind') ? value['kind'] : undefined;
      const variant = node.kinds.is(kind) ? node.variants.get(kind) : undefined;
      if (variant === undefined || typeof kind !== 'string') {
        faults.push({
          code: 'variant.unknown',
          message: `expected ${node.kinds.expected}, found ${shown(kind)}`,
          path: [...path, 'kind'],
        });
        return undefined;
      }
      return decodeObject(variant, value, path, faults, kind);
    }
    case 'custom': {
      const decoded = node.decode(value, path);
      if (decoded.ok) return decoded.value;
      faults.push(...decoded.diagnostics);
      return undefined;
    }
    case 'list':
      if (!Array.isArray(value)) {
        faults.push(invalid(path, 'an array', value));
        return undefined;
      }
      return value.map((item, index) => decodeNode(node.item, item, [...path, index], faults));
  }
}

/**
 * An object's fields, each checked against its own, then each key that is
 * none refused. `kind` is a variant's name, which it is stored with and which
 * is none of its fields.
 */
function decodeObject(
  node: PlannedObject,
  value: unknown,
  path: DecodePath,
  faults: Diagnostic[],
  kind: string | null,
): Record<string, unknown> | undefined {
  if (!isRecord(value)) {
    faults.push(invalid(path, 'an object', value));
    return undefined;
  }
  const whole = decodeWhole(node, value, path, kind);
  if (whole !== undefined) return whole;
  // Something does not fit: read again field by field, and say where.
  // A copy of the object's shape, filled in: see `PlannedObject.shape`.
  const out: Record<string, unknown> = { ...node.shape };
  if (kind !== null) out['kind'] = kind;
  for (const { key, node: field } of node.entries) {
    // Its own keys only, here and below: a file may name a key `constructor`,
    // which every object answers to without holding it.
    if (!Object.hasOwn(value, key)) {
      faults.push(missing([...path, key]));
      continue;
    }
    const held = value[key];
    if (field.form !== 'leaf') {
      out[key] = decodeNode(field, held, [...path, key], faults);
    } else if (field.check.is(held)) {
      // Most fields are leaves: no path is built for one unless it is refused.
      out[key] = held;
    } else {
      faults.push(invalid([...path, key], field.check.expected, held));
    }
  }
  for (const key in value) {
    if (Object.hasOwn(value, key) && !node.keys.has(key) && !(kind !== null && key === 'kind')) {
      faults.push(unexpected([...path, key]));
    }
  }
  return out;
}

/**
 * An object every field of which fits, read in one pass over its own keys;
 * `undefined` at the first thing that does not, for `decodeObject` to read it
 * again and name each fault where it sits. What a file holds almost always
 * fits, and a scene's ten thousand components are read here once each, with
 * no path built and no key looked up twice.
 */
function decodeWhole(
  node: PlannedObject,
  value: Readonly<Record<string, unknown>>,
  path: DecodePath,
  kind: string | null,
): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = { ...node.shape };
  if (kind !== null) out['kind'] = kind;
  let found = 0;
  for (const key in value) {
    if (!Object.hasOwn(value, key) || (kind !== null && key === 'kind')) continue;
    const entry = node.byKey.get(key);
    if (entry === undefined) return undefined;
    const held = value[key];
    if (entry.node.form === 'leaf') {
      if (!entry.node.check.is(held)) return undefined;
      out[key] = held;
    } else {
      // Its faults are thrown away with it: the second reading finds them again, at their paths.
      const faults: Diagnostic[] = [];
      const decoded = decodeNode(entry.node, held, path, faults);
      if (faults.length > 0) return undefined;
      out[key] = decoded;
    }
    found += 1;
  }
  return found === node.entries.length ? out : undefined;
}

// ---------------------------------------------------------------- defaults

/** What a schema's fields declare as their defaults, as plain data the decoder then checks. */
function declared(fields: Schema): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(fields)) out[key] = declaredValue(field);
  return out;
}

function declaredValue(field: SchemaField): unknown {
  switch (field.type) {
    case 'asset':
    case 'entity':
      return null;
    case 'object':
      return declared(field.fields);
    case 'union':
      return declaredVariant(field.variants, field.default);
    default:
      return field.default;
  }
}

/** A variant at its declared defaults, under its `kind`; the `kind` alone when it names none, for the decoder to refuse. */
function declaredVariant(variants: Variants, kind: string): Record<string, unknown> {
  const variant = Object.hasOwn(variants, kind) ? variants[kind] : undefined;
  return { kind, ...(variant === undefined ? {} : declared(variant.fields)) };
}

/** A union field of a schema. */
type UnionField = Extract<SchemaField, { readonly type: 'union' }>;

/** The value of a union field: one of its variants, under its `kind`. */
type UnionValue<F extends UnionField> = Infer<{ readonly variant: F }>['variant'];

/** Whether a variant is of `kind`, by the one field that says it. */
function isVariant<V, K extends string>(value: V, kind: K): value is Extract<V, { kind: K }> {
  return isRecord(value) && value['kind'] === kind;
}

/**
 * A union field's factory: each variant at its defaults, typed as the variant
 * asked for — `createGeometry('box')` is a box, whose fields a caller writes
 * with no cast. Planned once, here; a new value each time.
 */
export function variantFactory<const F extends UnionField>(
  field: F,
): <K extends VariantName<F>>(kind: K) => Extract<UnionValue<F>, { kind: K }> {
  const plan = planFields({ variant: field });
  return (kind) => {
    const made = plan.createVariant('variant', kind);
    if (!isVariant(made, kind)) throw new Error(`The variant "${kind}" was made as another`);
    return made;
  };
}

/**
 * A union field's variant at its defaults, under its `kind`: what choosing it
 * in the Inspector's selector writes, as one value, for any schema. A new value
 * each time. Typed code that knows its schema asks `FieldPlan.createVariant`,
 * which says the same through the decoder.
 */
export function variantDefaults(field: UnionField, kind: string): Record<string, unknown> {
  return structuredClone(declaredVariant(field.variants, kind));
}

// -------------------------------------------------------------- conditions

/** Whether a value satisfies a condition: what a row's visibility asks of the field it reads. */
export function conditionHolds(condition: ShownWhen, value: unknown): boolean {
  if ('equals' in condition) return value === condition.equals;
  if ('oneOf' in condition) return condition.oneOf.some((option) => option === value);
  return value !== condition.notEquals;
}

/** A condition as a refusal quotes it: `equals "sun"`. */
function said(condition: ShownWhen): string {
  if ('equals' in condition) return `equals ${shown(condition.equals)}`;
  if ('oneOf' in condition) return `is one of ${condition.oneOf.map(shown).join(', ')}`;
  return `differs from ${shown(condition.notEquals)}`;
}

function valuesOf(condition: ShownWhen): readonly ConditionValue[] {
  if ('equals' in condition) return [condition.equals];
  if ('oneOf' in condition) return condition.oneOf;
  return [condition.notEquals];
}

/**
 * Why a field's condition cannot be met, or `null`: the field it reads is
 * found in none of the objects around it, nearest first, or holds no value the
 * condition names.
 */
function conditionProblem(where: string, condition: ShownWhen, around: readonly PlannedObject[]): string | null {
  const name = condition.field;
  const watched = around.find((object) => object.keys.has(name))?.entries.find((entry) => entry.key === name)?.node;
  if (watched === undefined) return `${where}: shown when "${name}", which is no field of its object nor of one around it`;
  const cannot = `${where}: shown when "${name}" ${said(condition)}, which that field cannot hold`;
  if (watched.form !== 'leaf') return `${cannot} (it holds no single value)`;
  const refused = valuesOf(condition).find((value) => !watched.check.is(value));
  return refused === undefined ? null : `${cannot} (expected ${watched.check.expected}, found ${shown(refused)})`;
}

/**
 * Every contradiction in an object's fields that its defaults do not show:
 * conditions, a variant claiming `kind`, the defaults of the variants that are
 * no default. `around` holds the objects enclosing it, nearest first; `where`
 * names it as the schema is written, a variant by its `kind`.
 */
function inspect(object: PlannedObject, around: readonly PlannedObject[], where: string, problems: string[]): void {
  const scopes = [object, ...around];
  for (const { key, field, node } of object.entries) {
    const at = where === '' ? key : `${where}.${key}`;
    const problem = field.shownWhen === undefined ? null : conditionProblem(at, field.shownWhen, scopes);
    if (problem !== null) problems.push(problem);
    inspectNode(field, node, scopes, at, problems);
  }
}

/** `inspect` for what one field holds: an object's fields, a union's variants, a list's item. */
function inspectNode(field: SchemaField, node: Planned, scopes: readonly PlannedObject[], at: string, problems: string[]): void {
  if (node.form === 'object') inspect(node, scopes, at, problems);
  // An item's conditions read the item first, then what holds the list.
  if (node.form === 'list' && field.type === 'list') inspectNode(field.item, node.item, scopes, `${at}[]`, problems);
  if (node.form !== 'union' || field.type !== 'union') return;
  for (const [kind, variant] of node.variants) {
    if (variant.keys.has('kind')) {
      problems.push(`${at}.${kind}.kind: a variant holds no field named "kind", which is what names the variant`);
    }
    inspect(variant, scopes, `${at}.${kind}`, problems);
    const faults: Diagnostic[] = [];
    decodeNode(node, declaredVariant(field.variants, kind), [at], faults);
    problems.push(...faults.map((fault) => `${fault.path.join('.')}: its default — ${fault.message}`));
  }
}

// ------------------------------------------------------------------ links

/**
 * The objects an asset fills under `object`, which sits at `path` in a value,
 * and why a `linkedBy` cannot be read: it names no field of its own object, or
 * one that is no asset. A variant adds no step to the path, its fields being
 * stored beside its `kind`; while another variant is chosen, the asset field
 * is not there, and nothing is linked.
 */
function planLinks(object: PlannedObject, path: readonly string[], links: LinkedObject[], problems: string[]): void {
  for (const { key, field, node } of object.entries) {
    const at = [...path, key];
    if (field.type === 'object' && field.linkedBy !== undefined) {
      const by = object.byKey.get(field.linkedBy)?.field;
      if (by?.type === 'asset') {
        links.push({ object: at, by: [...path, field.linkedBy], kind: by.kind, label: field.label });
      } else {
        const which = by === undefined ? 'no field of its object' : 'no asset field';
        problems.push(`${at.join('.')}: linked by "${field.linkedBy}", which is ${which}`);
      }
    }
    if (node.form === 'object') planLinks(node, at, links, problems);
    if (node.form === 'union') for (const variant of node.variants.values()) planLinks(variant, at, links, problems);
    // A link is found by fixed paths, which an item at an index has not.
    if (node.form === 'list' && linksUnder(field)) problems.push(`${at.join('.')}: a list's items link no asset`);
  }
}

/** Whether a field holds, at any depth, an object an asset fills. */
function linksUnder(field: SchemaField): boolean {
  switch (field.type) {
    case 'object':
      return field.linkedBy !== undefined || Object.values(field.fields).some(linksUnder);
    case 'union':
      return Object.values(field.variants).some((variant) => Object.values(variant.fields).some(linksUnder));
    case 'list':
      return linksUnder(field.item);
    default:
      return false;
  }
}

// ------------------------------------------------------------------ walks

function activeVariant(node: PlannedUnion, value: unknown): PlannedObject | undefined {
  if (!isRecord(value)) return undefined;
  const kind = value['kind'];
  return typeof kind === 'string' ? node.variants.get(kind) : undefined;
}

function collectReferences<T>(
  node: Planned,
  value: unknown,
  reference: Reference,
  is: (value: unknown) => value is T,
  out: (T | null)[],
): void {
  switch (node.form) {
    case 'leaf':
      if (node.reference === reference) out.push(is(value) ? value : null);
      return;
    case 'object':
      if (!isRecord(value)) return;
      for (const { key, node: field } of node.naming[reference]) collectReferences(field, value[key], reference, is, out);
      return;
    case 'union': {
      const variant = node.holds[reference] ? activeVariant(node, value) : undefined;
      if (variant !== undefined) collectReferences(variant, value, reference, is, out);
      return;
    }
    case 'custom':
      return;
    case 'list':
      if (node.holds[reference] && Array.isArray(value)) for (const item of value) collectReferences(node.item, item, reference, is, out);
      return;
  }
}

/** Every string in a value, at any depth: the candidates of data only its owner can read. */
function stringsIn(value: unknown, out: string[]): void {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const item of value) stringsIn(item, out);
  else if (isRecord(value)) for (const item of Object.values(value)) stringsIn(item, out);
}

function collectCandidates(node: Planned, value: unknown, out: string[]): void {
  switch (node.form) {
    case 'leaf':
      return;
    case 'object':
      if (!node.holds.candidates || !isRecord(value)) return;
      for (const { key, node: field } of node.entries) collectCandidates(field, value[key], out);
      return;
    case 'union': {
      const variant = node.holds.candidates ? activeVariant(node, value) : undefined;
      if (variant !== undefined) collectCandidates(variant, value, out);
      return;
    }
    case 'custom':
      if (node.candidates) stringsIn(value, out);
      return;
    case 'list':
      if (node.holds.candidates && Array.isArray(value)) for (const item of value) collectCandidates(node.item, item, out);
      return;
  }
}

/** What an entity is called from now on: `undefined` for one that keeps its id, `null` for one that is to be named no more. */
type Rename = (id: EntityId) => EntityId | null | undefined;

/** Every string in a value that is an id `rename` answers for, replaced by its answer, at any depth. */
function renamedStrings(value: unknown, rename: Rename): unknown {
  if (typeof value === 'string') return (isEntityId(value) ? rename(value) : undefined) ?? value;
  if (Array.isArray(value)) return value.map((item) => renamedStrings(item, rename));
  if (!isRecord(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) out[key] = renamedStrings(item, rename);
  return out;
}

/**
 * A copy of `value` with its entity fields and candidate strings renamed. An
 * object's copy holds its fields alone — and a variant's its `kind` — so that
 * what a caller holds beside them, a component's id and type, is not read as
 * fields the schema does not have.
 */
function renamed(node: Planned, value: unknown, rename: Rename): unknown {
  switch (node.form) {
    case 'leaf': {
      const to = node.reference === 'entity' && isEntityId(value) ? rename(value) : undefined;
      return to === undefined ? value : to;
    }
    case 'object':
      return renamedObject(node, value, rename, null);
    case 'union': {
      const variant = activeVariant(node, value);
      return variant === undefined || !isRecord(value) ? value : renamedObject(variant, value, rename, value['kind']);
    }
    case 'custom': {
      if (!node.candidates) return value;
      if (!node.byName || !isRecord(value)) return renamedStrings(value, rename);
      const out: Record<string, unknown> = {};
      for (const [name, held] of Object.entries(value)) {
        if (!isEntityId(held) || rename(held) !== null) out[name] = renamedStrings(held, rename);
      }
      return out;
    }
    case 'list':
      return Array.isArray(value) ? value.map((item) => renamed(node.item, item, rename)) : value;
  }
}

function renamedObject(node: PlannedObject, value: unknown, rename: Rename, kind: unknown): unknown {
  if (!isRecord(value)) return value;
  const out: Record<string, unknown> = kind === null ? {} : { kind };
  for (const { key, node: field } of node.entries) out[key] = renamed(field, value[key], rename);
  return out;
}

/** `changes`, for what sits at `path`: the root of a value, at none, or one of its fields. */
function collectChanges(node: Planned, before: unknown, after: unknown, path: string, out: Record<string, unknown>): void {
  if (sameData(before, after)) return;
  const at = (key: string): string => (path === '' ? key : `${path}.${key}`);
  if (node.form === 'object' && isRecord(before) && isRecord(after)) {
    for (const { key, node: field } of node.entries) collectChanges(field, before[key], after[key], at(key), out);
  } else if (node.form === 'custom' && node.byName && isRecord(before) && isRecord(after)) {
    for (const [key, held] of Object.entries(after)) if (!sameData(before[key], held)) out[at(key)] = held;
  } else {
    out[path] = after;
  }
}

/**
 * A copy of `value` with `held` at `path`, and of each object on the way. Under
 * a record held by name, what is left of the path is the name: it may hold a dot.
 */
function laid(node: Planned | undefined, value: unknown, path: string, held: unknown): Readonly<Record<string, unknown>> {
  const fields = isRecord(value) ? value : {};
  const end = path.indexOf('.');
  if (node?.form !== 'object' || end < 0) return { ...fields, [path]: held };
  const key = path.slice(0, end);
  return { ...fields, [key]: laid(node.byKey.get(key)?.node, fields[key], path.slice(end + 1), held) };
}

/**
 * Everything derived from a schema, computed once, when its type is defined.
 *
 * Throws on a schema that contradicts itself — a default its own field
 * refuses, in any variant; a `shownWhen` that names no field around it or a
 * value that field cannot hold; a variant with a field named `kind`; a
 * `linkedBy` that names no asset field beside its object — since
 * such a schema is a mistake in the code that wrote it, and is found the first
 * time that code is loaded, by any test.
 *
 * A range is never checked, in a default or in a stored value: `min`, `max`
 * and `step` say what a slider offers, and a file may hold what a hand wrote.
 */
export function planFields<const S extends Schema>(schema: S): FieldPlan<S> {
  const fields: Schema = schema;
  const root = planObject(fields);

  const decode = (value: unknown, path: DecodePath): Decoded<Infer<S>> => {
    const faults: Diagnostic[] = [];
    const out = decodeObject(root, value, path, faults, null);
    if (out === undefined || faults.length > 0) return { ok: false, diagnostics: faults };
    // The one place the kernel claims a type. `out` holds exactly the schema's
    // keys, each checked against its field above, through every object and
    // the variant its `kind` names, which is what `Infer<S>` says — but a loop
    // over a schema's entries cannot be typed as the mapped type over its keys,
    // so the compiler has to be told. Every value the kernel hands out leaves
    // through here: the defaults, a variant's, a renamed value.
    return { ok: true, value: out as Infer<S> };
  };

  /** A value the kernel built itself, through the one typed exit; a failure is a defect of this file. */
  const rebuilt = (value: unknown, what: string): Infer<S> => {
    const decoded = decode(value, []);
    if (decoded.ok) return decoded.value;
    throw new Error(formatDiagnostics(`${what} no longer fits its schema:`, decoded.diagnostics));
  };

  const declaredRoot = declared(fields);
  const defaults = decode(declaredRoot, []);
  const problems = defaults.ok
    ? []
    : defaults.diagnostics.map((fault) => `${fault.path.join('.')}: its default — ${fault.message}`);
  inspect(root, [], '', problems);
  const links: LinkedObject[] = [];
  planLinks(root, [], links, problems);
  if (!defaults.ok || problems.length > 0) {
    throw new Error(['A schema contradicts itself:', ...new Set(problems)].join('\n  '));
  }

  return {
    defaults: defaults.value,
    decode,
    assets: (value) => {
      const out: (AssetId | null)[] = [];
      collectReferences(root, value, 'asset', isAssetId, out);
      return out;
    },
    entities: (value) => {
      const out: (EntityId | null)[] = [];
      collectReferences(root, value, 'entity', isEntityId, out);
      return out;
    },
    candidates: (value) => {
      const out: string[] = [];
      collectCandidates(root, value, out);
      return out;
    },
    renameEntities: (value, rename) => {
      if (!root.holds.entity && !root.holds.candidates) return value;
      let any = false;
      const out = renamed(root, value, (id) => {
        const to = rename(id);
        any ||= to !== undefined;
        return to;
      });
      return any ? rebuilt(out, 'A renamed value') : value;
    },
    changes: (before, after) => {
      const out: Record<string, unknown> = {};
      collectChanges(root, before, after, '', out);
      return out;
    },
    withChanges: (value, changes) => {
      let out: Readonly<Record<string, unknown>> = value;
      for (const [path, held] of Object.entries(changes)) out = laid(root, out, path, held);
      return out;
    },
    createVariant: (field, variant) => {
      const union = Object.hasOwn(fields, field) ? fields[field] : undefined;
      const kind: string = variant;
      if (union?.type !== 'union' || !Object.hasOwn(union.variants, kind)) {
        throw new Error(`"${kind}" is no variant of the field "${field}"`);
      }
      const value = rebuilt({ ...declaredRoot, [field]: declaredVariant(union.variants, kind) }, `The variant "${kind}"`);
      return structuredClone(value[field]);
    },
    links,
  };
}

/** What `planValue` derives from one field: its default and its decoder. */
export interface ValuePlan<T> {
  readonly default: T;
  /** A stored value, checked as `FieldPlan.decode` checks a field, each fault's path starting with `path`. */
  decode(value: unknown, path: DecodePath): Decoded<T>;
}

/**
 * One field planned on its own, for a value that is no type's: a setting's.
 * Throws on a field that contradicts itself, as `planFields` does.
 */
export function planValue<const F extends SchemaField>(field: F): ValuePlan<FieldValue<F>> {
  const plan = planFields({ value: field });
  return {
    default: plan.defaults.value,
    decode: (value, path) => {
      const decoded = plan.decode({ value }, path);
      if (decoded.ok) return { ok: true, value: decoded.value.value };
      // The wrapper's key is no part of where the value sits.
      const at = path.length;
      return {
        ok: false,
        diagnostics: decoded.diagnostics.map((fault) => ({ ...fault, path: [...fault.path.slice(0, at), ...fault.path.slice(at + 1)] })),
      };
    },
  };
}
