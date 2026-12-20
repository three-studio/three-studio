/*
 * The project's collision layers, and the one rule of the matrix between them.
 *
 * A file of its own because the rule has three readers — the running world's
 * collision groups, the checkboxes of Project Settings and the world's
 * warnings — and is written once, here.
 */
import {
  checks,
  invalid,
  listOf,
  RecordReader,
  type DecodePath,
  type Decoded,
  type Diagnostic,
} from '../decoded';
import type { FieldValue, SchemaField } from '../fieldSchema';

/** The layer every collider starts on, and the one a collider naming a removed layer collides as. */
export const DEFAULT_LAYER_ID = 'default';

/** Rapier's ceiling: its collision groups are sixteen bits of membership and sixteen of filter. */
export const MAX_COLLISION_LAYERS = 16;

/**
 * One collision layer of the project, as `physics.layers` holds it.
 *
 * - `id`: what a collider names. Never shown, never reused, and not a bit: the
 *   running world assigns those.
 * - `name`: what the Inspector and the matrix show. Unique in the table.
 * - `ignores`: ids of the layers it passes through. Two layers touch unless
 *   either lists the other, so the matrix is stored as what passes through and
 *   a new layer meets everything, as in Unity and Godot.
 */
export const collisionLayerField = {
  type: 'object',
  label: 'Layer',
  fields: {
    id: { type: 'string', label: 'Id', default: '' },
    name: { type: 'string', label: 'Name', default: '' },
    ignores: { type: 'list', label: 'Ignores', item: { type: 'string', label: 'Layer', default: '' }, default: [] },
  },
} as const satisfies SchemaField;

export type CollisionLayer = FieldValue<typeof collisionLayerField>;

/** Every project's first layer, which can be neither removed nor renamed. */
export function createDefaultLayer(): CollisionLayer {
  return { id: DEFAULT_LAYER_ID, name: 'Default', ignores: [] };
}

/**
 * Whether colliders on these two layers meet: neither lists the other.
 *
 * Either side is enough to part them, so a pair hand-edited on one side only
 * still reads. A layer may list itself — debris that passes through debris. An
 * id the table does not hold reads as Default, as the world builds a collider
 * that names one.
 */
export function layersTouch(layers: readonly CollisionLayer[], a: string, b: string): boolean {
  const first = layerOf(layers, a);
  const second = layerOf(layers, b);
  return !first.ignores.includes(second.id) && !second.ignores.includes(first.id);
}

/**
 * A new table in which the two layers touch or part, for Project Settings'
 * draft.
 *
 * Ticked, each id leaves the other's list. Unticked, the later layer joins the
 * earlier one's, unless the two already part: one side, always the same, so a
 * diff of `project.json` shows one line per checkbox.
 */
export function setLayersTouch(
  layers: readonly CollisionLayer[],
  a: string,
  b: string,
  touch: boolean,
): CollisionLayer[] {
  if (touch) {
    return layers.map((layer) => {
      const other = layer.id === a ? b : layer.id === b ? a : null;
      return other === null ? layer : { ...layer, ignores: layer.ignores.filter((id) => id !== other) };
    });
  }
  if (!layersTouch(layers, a, b)) return [...layers];
  const index = (id: string) => layers.findIndex((layer) => layer.id === id);
  const [earlier, later] = index(a) <= index(b) ? [a, b] : [b, a];
  return layers.map((layer) => (layer.id === earlier ? { ...layer, ignores: [...layer.ignores, later] } : layer));
}

/**
 * Why the table cannot be saved, or `null` when it can.
 *
 * A Collider's Layer row lists the layers by name, so a name left empty
 * shows as nothing, and two alike would read as one: choosing the second
 * would write the first.
 */
export function layerNamesProblem(layers: readonly CollisionLayer[]): string | null {
  const seen = new Set<string>();
  for (const layer of layers) {
    const name = layer.name.trim();
    if (name === '') return 'Every layer needs a name.';
    if (seen.has(name)) return `Two layers are named "${name}": a Collider's Layer lists them by name.`;
    seen.add(name);
  }
  return null;
}

/** The layer a collider naming this id is on: its own, or Default once the table no longer has it. */
function layerOf(layers: readonly CollisionLayer[], id: string): CollisionLayer {
  return (
    layers.find((layer) => layer.id === id) ??
    layers.find((layer) => layer.id === DEFAULT_LAYER_ID) ??
    createDefaultLayer()
  );
}

/**
 * Why a table breaks the rules every table `conformLayers` makes keeps, or
 * `null`: Default first, at most sixteen, each id once and never empty, and
 * each layer ignoring only layers of the table.
 */
export function layerTableProblem(layers: readonly CollisionLayer[]): string | null {
  const [first] = layers;
  if (first?.id !== DEFAULT_LAYER_ID) return `expected "${DEFAULT_LAYER_ID}" first, found ${first === undefined ? 'no layer' : `"${first.id}"`}`;
  if (layers.length > MAX_COLLISION_LAYERS) return `expected at most ${MAX_COLLISION_LAYERS} layers, found ${layers.length}`;
  const ids = new Set<string>();
  for (const layer of layers) {
    if (layer.id === '') return 'a layer\'s id is empty';
    if (ids.has(layer.id)) return `"${layer.id}" is the id of two layers`;
    ids.add(layer.id);
  }
  for (const layer of layers) {
    const stranger = layer.ignores.find((other) => !ids.has(other));
    if (stranger !== undefined) return `"${layer.id}" ignores "${stranger}", which is no layer of the table`;
  }
  return null;
}

function decodeLayer(value: unknown, path: DecodePath): Decoded<CollisionLayer> {
  const layer = new RecordReader(value, path);
  return layer.done({
    id: layer.read('id', checks.string),
    name: layer.read('name', checks.string),
    ignores: layer.read('ignores', listOf(checks.string)),
  });
}

/**
 * The table of a project file, decoded: each layer field by field, then the
 * table held to the rules `conformLayers` makes it keep — so a table the
 * editor wrote always reads, and one a hand broke is refused, where
 * `conformLayers` would have mended it into a table nobody chose.
 */
export function decodeLayers(value: unknown, path: DecodePath): Decoded<CollisionLayer[]> {
  if (!Array.isArray(value)) return { ok: false, diagnostics: [invalid(path, 'a list of layers', value)] };
  const layers: CollisionLayer[] = [];
  const diagnostics: Diagnostic[] = [];
  value.forEach((entry: unknown, index) => {
    const layer = decodeLayer(entry, [...path, index]);
    if (layer.ok) layers.push(layer.value);
    else diagnostics.push(...layer.diagnostics);
  });
  if (diagnostics.length > 0) return { ok: false, diagnostics };
  const problem = layerTableProblem(layers);
  return problem === null ? { ok: true, value: layers } : { ok: false, diagnostics: [{ code: 'layers.invalid', message: problem, path }] };
}

