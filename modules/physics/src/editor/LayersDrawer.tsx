import { createId } from '@three-studio/core';
import { INPUT, type DrawerProps } from '@three-studio/editor';
import {
  DEFAULT_LAYER_ID,
  MAX_COLLISION_LAYERS,
  layersTouch,
  setLayersTouch,
  type CollisionLayer,
} from '@three-studio/physics/core';
import { Field, tooltip } from '@three-studio/ui';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

/**
 * `physics.layers`: the layers, then the matrix of which pairs touch.
 *
 * The table is held here as typed, apart from the draft: a table its setting
 * refuses — two layers of one name — stays on screen with its reason, where
 * the draft keeps the last one it accepted, and Save waits.
 */
export function LayersDrawer({ value, onChange, problem }: DrawerProps<readonly CollisionLayer[]>) {
  const [layers, setLayers] = useState(value);
  const change = (next: CollisionLayer[]) => {
    setLayers(next);
    onChange(next);
  };
  return (
    <>
      <Field label="Layers" hint="Every Collider starts on Default. Removing a layer puts its Colliders on Default." group>
        <LayerList layers={layers} problem={problem} onChange={change} />
      </Field>
      <Field
        label="Collision matrix"
        hint="Ticked pairs touch. Unticked pairs pass through each other, and their sensors do not see each other."
        group
      >
        <CollisionMatrix layers={layers} onChange={change} />
      </Field>
    </>
  );
}

/** The layers in table order: Default as it is, every other one renamed or removed in place. */
function LayerList({
  layers,
  problem,
  onChange,
}: {
  layers: readonly CollisionLayer[];
  problem: string | null;
  onChange: (layers: CollisionLayer[]) => void;
}) {
  const full = layers.length >= MAX_COLLISION_LAYERS;
  return (
    <div className="flex flex-col gap-1">
      {layers.map((layer) =>
        layer.id === DEFAULT_LAYER_ID ? (
          // Every collider starts on it, and one whose layer is gone collides
          // as it: it can be neither renamed nor removed.
          <p key={layer.id} className="py-1 text-2xs text-ink">
            {layer.name}
          </p>
        ) : (
          <div key={layer.id} className="flex items-center gap-1.5">
            <input
              aria-label="Layer name"
              value={layer.name}
              onChange={(event) =>
                onChange(
                  layers.map((other) =>
                    other.id === layer.id ? { ...other, name: event.target.value } : other,
                  ),
                )
              }
              className={INPUT}
            />
            <button
              type="button"
              aria-label={`Remove ${layer.name}`}
              {...tooltip('Remove layer')}
              // What the others ignore of it goes when the table is saved.
              onClick={() => onChange(layers.filter((other) => other.id !== layer.id))}
              className="rounded-sm p-1 text-ink-dim hover:bg-surface-3 hover:text-error"
            >
              <Trash2 size={11} />
            </button>
          </div>
        ),
      )}
      {problem && <p className="text-2xs text-error">{problem}</p>}
      <button
        type="button"
        disabled={full}
        {...tooltip(full ? `A project holds ${MAX_COLLISION_LAYERS} layers at most` : undefined)}
        onClick={() =>
          onChange([...layers, { id: createId(), name: nextLayerName(layers), ignores: [] }])
        }
        className="flex items-center gap-1 self-start rounded-sm px-2 py-1 text-2xs text-ink-muted hover:bg-surface-3 hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink-muted"
      >
        <Plus size={11} />
        Add layer
      </button>
    </div>
  );
}

/** The first "Layer N" no layer is named, counting from 1. */
function nextLayerName(layers: readonly CollisionLayer[]): string {
  const names = new Set(layers.map((layer) => layer.name));
  let n = 1;
  while (names.has(`Layer ${n}`)) n += 1;
  return `Layer ${n}`;
}

/**
 * Unity's triangle: a row per layer in table order, a column per layer in
 * reverse, and a checkbox where the column's layer is not before the row's, so
 * each pair is shown once. Column names run upwards, so sixteen fit.
 */
function CollisionMatrix({
  layers,
  onChange,
}: {
  layers: readonly CollisionLayer[];
  onChange: (layers: CollisionLayer[]) => void;
}) {
  const columns = layers.map((layer, index) => ({ layer, index })).reverse();
  return (
    <table className="border-collapse text-2xs">
      <thead>
        <tr>
          <th />
          {columns.map(({ layer }) => (
            <th key={layer.id} scope="col" className="px-0.5 pb-1 align-bottom font-normal text-ink-muted">
              <span className="inline-block rotate-180 whitespace-nowrap [writing-mode:vertical-rl]">
                {layer.name}
              </span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {layers.map((row, rowIndex) => (
          <tr key={row.id}>
            <th scope="row" className="whitespace-nowrap pr-2 text-right font-normal text-ink-muted">
              {row.name}
            </th>
            {columns.map(({ layer: column, index }) => (
              <td key={column.id} className="p-0.5 text-center">
                {index >= rowIndex && (
                  <input
                    type="checkbox"
                    aria-label={`${row.name} and ${column.name} touch`}
                    checked={layersTouch(layers, row.id, column.id)}
                    onChange={(event) =>
                      onChange(setLayersTouch(layers, row.id, column.id, event.target.checked))
                    }
                  />
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
