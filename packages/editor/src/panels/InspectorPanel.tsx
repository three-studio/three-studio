import {
  addableTypes,
  componentFits,
  componentsOf,
  splitInstancedId,
  type AssetId,
  type EntityId,
} from '@three-studio/core';
import { Boxes, Plus, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { contextFor, contextForAsset } from '../commands/command';
import { revealAsset } from '../commands/assetCommands';
import { revertEntityOverride } from '../commands/prefabCommands';
import { addComponentWithDependencies } from '../commands/sceneCommands';
import { InspectorBinding, inspectorSignature } from '../inspector/buildInspector';
import type { AssetFieldActions } from '../inspector/assetField';
import { sceneSignature } from '../inspector/schema';
import { selectLibraries } from '../services/assets';
import { selectSceneName } from '../services/project';
import {
  selectComponentRevision,
  selectContent,
  selectPrefabOpen,
  selectSelection,
} from '../services/documents';
import { useRegistries } from '../registriesContext';
import { useServices } from '../servicesContext';
import { STOP_TO_EDIT, useSceneLocked } from '../state/sceneLock';
import { DropdownMenu, tooltip } from '@three-studio/ui';
import { AssetInspector } from './AssetInspector';

/**
 * What the Inspector shows: the asset clicked in the Project panel, else the
 * selected entities, else the scene. The asset and the selection exclude each
 * other (the ui service's `inspectedAsset`), so whichever was asked for last.
 */
export function InspectorPanel() {
  const registries = useRegistries();
  const services = useServices();
  /*
   * What the Inspector's asset slots cannot reach for themselves: a component's
   * and an asset's alike, since a material asset holds the same texture slots a
   * mesh's linked material does.
   *
   * The panel is where they come from because it is the outermost thing that owns
   * an Inspector: a Tweakpane control reaching into the import store closed an
   * import cycle, and one reaching into the dock decided which panel is in front
   * — neither is a field table's business. Kept for as long as the registries and
   * the services rather than rebuilt per render: those are the window's and do
   * not change, and a new object each render would rebuild the pane.
   */
  const actions = useMemo<AssetFieldActions>(
    () => ({
      overlays: services.overlays,
      assets: services.assets,
      importAssets: async () => (await services.import.browse())?.imported ?? [],
      reveal: (assetId: AssetId) => revealAsset.run(contextForAsset(registries, services, assetId)),
    }),
    [registries, services],
  );
  const inspected = useStore(services.ui.store, (state) => state.inspectedAsset);
  // Gone from the manifest — removed, or refused at a refresh —, the asset
  // leaves the Inspector to the scene.
  const asset = useStore(services.assets.store, (state) =>
    inspected === null ? undefined : state.manifest.assets.find((candidate) => candidate.id === inspected),
  );
  return asset === undefined ? (
    <EntityInspector actions={actions} />
  ) : (
    <AssetInspector key={asset.id} asset={asset} actions={actions} />
  );
}

function EntityInspector({ actions }: { actions: AssetFieldActions }) {
  const registries = useRegistries();
  const services = useServices();
  const { documents } = services;
  const selection = useStore(documents.store, selectSelection);
  // The environment alone, not the document: immer keeps the identity of what a
  // mutation did not touch, so moving an entity does not re-key the scene pane.
  const environment = useStore(documents.store, (s) => selectContent(s).environment);
  // The scene pane leaves out the scene's Name while a prefab is open, so
  // opening or leaving one changes its shape. It was rebuilt then only because
  // the selection happened to change identity on the way.
  const prefabOpen = useStore(documents.store, selectPrefabOpen);
  // The scene pane's Name reads the window's entry in the scene list, not the
  // document — the file name is the name — so nothing else here moves when Save
  // As or Rename Scene… changes it, and the field went on naming the scene the
  // window had just left. A string, so walking the list again re-renders nothing.
  const sceneName = useStore(services.project.store, selectSceneName);
  // Named rather than recomputed: `isSingle` is one of the three cases nobody
  // had a word for, and the panel is where the missing word was most obvious.
  const selected = documents.selection();
  const entityId = selected.isSingle ? selected.primary ?? undefined : undefined;
  /*
   * The selected entity, not the whole scene.
   *
   * Immer keeps the identity of anything a mutation did not touch, so this
   * reference is an exact "the thing on screen changed". Subscribing to `scene`
   * refreshed every Tweakpane binding on *every* mutation — dragging one cube
   * refreshed the Inspector of a different one, sixty times a second.
   *
   * For an id a prefab produced, the document entity is the instance that placed
   * it: that is where an override is written, so it is the right thing to watch.
   */
  const watched = useStore(documents.store, (state) => {
    if (entityId === undefined) return undefined;
    const parts = splitInstancedId(entityId);
    return selectContent(state).entities.get(parts === null ? entityId : parts.owner);
  });
  /*
   * And the components, which the entity above cannot speak for.
   *
   * A component lives in `scene.components`, not in its entity, so **adding,
   * editing or removing one moves nothing in `watched`**. The panel therefore
   * showed a freshly added component only once something else happened to wake
   * it — a gizmo drag, a reselection — and undoing an edit to a component field
   * left the value that had just been taken back on screen.
   */
  const componentRevision = useStore(documents.store, selectComponentRevision);

  // The libraries a pane shows without the document moving. A linked asset's
  // values: an edit or its undo changes them and no entity, and they decide
  // which of its rows show. The prefabs: an instance's contents are
  // selectable, and editing a prefab changes what fields exist.
  const libraries = useStore(services.assets.store, useShallow(selectLibraries));
  const entity = entityId === undefined ? undefined : documents.expanded().scene.entities.get(entityId);
  const instance = entityId === undefined ? null : splitInstancedId(entityId);

  const containerRef = useRef<HTMLDivElement>(null);
  const bindingRef = useRef<InspectorBinding | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  /*
   * Read-only while the game runs, all of it: every field, the linked material
   * ones included, and every action. A material edited during Play would show
   * nowhere — the game keeps the table it started with, and the edit view is
   * behind it — and its undo would wait for Stop with the rest.
   *
   * But the rows of the fields a type marks tunable, which write the running
   * world and not the document (the play service's tuning).
   */
  const locked = useSceneLocked();
  // What was tuned during Play: a kind tuned brings its rows, and a value tuned
  // has to stay on screen, though the document did not move. The lock as well:
  // the rows show what was tuned only while the game runs, and the document's
  // again from Stop. Left on screen after it, a tuned Y beside a Z then edited
  // went into the document with the Z, as the row writes its whole vector.
  const tuningRevision = useStore(services.play.store, (s) => s.tuningRevision);

  // The pane is rebuilt only when the *shape* of the entity changes; ordinary
  // value edits are pushed through `refresh`, which keeps focus and drag state.
  // The script build revision is part of that shape, so recompiling brings new
  // script properties into the panel — see the signature below.
  const scriptRevision = useStore(services.scripts.store, (s) => s.revision);
  // So are the assets themselves: a dropdown's options are computed when the
  // pane is built, so importing a texture has to rebuild it or the new file
  // cannot be chosen without deselecting and selecting again.
  const assetRevision = useStore(services.assets.store, (s) => s.revision);
  // And the project's settings, which a pane may list choices from when it is
  // built — the collision layers — and key itself by: a setting changed asks
  // for the signature again, and only a pane keyed on it is rebuilt. Without
  // it, a layer renamed in Project Settings kept its old name in the list
  // until something else rebuilt the pane.
  const settings = useStore(services.project.store, (s) => s.project?.settings);
  // With nothing selected the pane is the scene's own — Blender's Scene tab —
  // so the shape that decides a rebuild is the scene's, not an entity's. Both
  // signatures carry what they identify, so one key serves both panes.
  const signature = useMemo(() => {
    /*
     * The scene pane has no scripts in it, so the script revision is only on the
     * entity paths. It used to be read inside `inspectorSignature`, from within
     * a switch arm — a store lookup buried in a function whose whole job was to
     * be a pure reading of the schema. It belongs here with the other
     * revisions, and it has to be here rather than nowhere: recompiling a script
     * can change which properties it declares without changing their number, and
     * a shape of the same width would say nothing had moved.
     */
    if (selection.length === 0) {
      return `${sceneSignature(environment, prefabOpen)}#${assetRevision}`;
    }
    if (entityId !== undefined) {
      return `${inspectorSignature(registries, services, entityId)}#${assetRevision}#${scriptRevision}`;
    }

    /*
     * For several, the shape is the shapes of all of them.
     *
     * The panel shows the components they have in common, so it has to be rebuilt
     * when any one of them gains or loses one — and the ids are in it too, since
     * selecting a different set of the same shapes is a different pane.
     */
    const shapes = selection.map((id) => `${id}:${inspectorSignature(registries, services, id)}`).join('|');
    return `${shapes}#${assetRevision}#${scriptRevision}`;
    // `componentRevision` moves on every write under `components`, including a
    // slider mid-drag. That costs one string rebuild: the value comes out the
    // same, the effect below does not re-run, and only `refresh()` — which is
    // what a drag wants anyway — reaches the pane.
  }, [
    registries,
    services,
    selection,
    entityId,
    environment,
    prefabOpen,
    entity,
    scriptRevision,
    assetRevision,
    settings,
    libraries,
    componentRevision,
    tuningRevision,
    locked,
  ]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || signature === '') return;

    const binding = new InspectorBinding(
      registries,
      services,
      container,
      entityId !== undefined
        ? { kind: 'entity', entityId }
        : selection.length > 1
          ? { kind: 'entities', ids: selection }
          : { kind: 'scene' },
      actions,
    );
    // Read now rather than from `locked`, so that the lock is not one of this
    // effect's dependencies: Play and Stop would rebuild the pane and lose its
    // folds. A pane rebuilt during Play — an asset imported, a script
    // recompiled — comes up read-only from here; the effect below follows Play
    // and Stop on the pane that stays.
    binding.setReadOnly(services.documents.locked());
    bindingRef.current = binding;
    return () => {
      bindingRef.current = null;
      binding.dispose();
    };
  }, [registries, services, actions, signature, entityId, selection]);

  // The libraries are in here as well as the scene: undoing an edit to a
  // linked asset changes no entity, so without them the panel kept showing the
  // value that had just been taken back.
  //
  // And the environment for exactly the same reason. `watched` is the selected
  // entity, and the scene pane is what shows when nothing is selected — so
  // there was no dependency in this list that a background or a sky edit could
  // move, and nothing here rebuilds the pane either: `sceneSignature` carries
  // the modes, which decide the *rows*, not their values. Undo therefore took
  // the change back in the viewport and left every slider reading what had just
  // been undone.
  //
  // And `componentRevision`, for the half of the same problem that was not the
  // pane's shape but its values: every field the panel shows below the transform
  // reads a component, and no dependency here could move when one changed.
  //
  // And the scene's name, which the scene pane reads from the scene list.
  useEffect(() => {
    bindingRef.current?.refresh();
  }, [watched, environment, libraries, componentRevision, sceneName, tuningRevision, locked]);

  useEffect(() => {
    bindingRef.current?.setReadOnly(locked);
  }, [locked]);



  // Selected, but gone from the expansion — a prefab that no longer produces it.
  if (selection.length === 1 && !entity) return null;

  const existing = new Set(
    entityId === undefined
      ? []
      : componentsOf(registries, documents.expanded().scene, entityId).map((component) => component.type),
  );

  return (
    <div className="flex h-full w-full flex-col bg-surface-1">
      {entityId !== undefined && instance && (
        <PrefabBanner id={entityId} depth={instance.depth} locked={locked} />
      )}
      <div ref={containerRef} className="min-h-0 flex-1 overflow-auto p-1.5" />

      {/* The scene pane has nothing to add a component to. */}
      {entity && (
        <div className="shrink-0 border-t border-line p-2">
          <button
            ref={addButton}
            type="button"
            disabled={instance !== null || locked}
            {...tooltip(locked ? 'Add Component' : undefined, { hint: STOP_TO_EDIT })}
            onClick={() => setAddOpen((open) => !open)}
            className="flex h-7 w-full items-center justify-center gap-1.5 rounded-sm bg-surface-3 text-2xs text-ink enabled:hover:bg-surface-4 disabled:text-ink-dim"
          >
            <Plus size={13} />
            Add Component
          </button>
          {/* Above the button rather than over it, and no longer cut short by
              the panel: it floats, so the panel's edges do not hold it. */}
          {addOpen && (
            <DropdownMenu
              anchor={addButton}
              placement="above"
              onClose={() => setAddOpen(false)}
              items={addableTypes(registries).map((type) => ({
                label: registries.components.get(type)?.label ?? type,
                // What the types declare about each other — one of a type at
                // most unless it stacks, none beside a type it excludes — as
                // the command that adds it reads them.
                disabled: !componentFits(registries, type, existing),
                onSelect: () => addComponentWithDependencies(documents, registries, entity.id, type),
              }))}
            />
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Says why this entity is not quite the scene's own, because otherwise an edit
 * that lands somewhere unexpected — on the instance, not on the prefab — is
 * indistinguishable from one that did nothing.
 */
function PrefabBanner({ id, depth, locked }: { id: EntityId; depth: number; locked: boolean }) {
  const registries = useRegistries();
  const services = useServices();
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-line bg-prefab/10 px-2 py-1.5">
      <Boxes size={12} className="shrink-0 text-prefab" />
      <span className="min-w-0 flex-1 text-2xs text-ink-dim">
        {depth === 1
          ? 'From a prefab — edits are kept on this instance.'
          : `Inside ${depth} prefabs — edits are kept on the instance in this scene.`}
      </span>
      {(
        <button
          type="button"
          disabled={locked}
          {...tooltip('Revert to the prefab', { hint: locked ? STOP_TO_EDIT : undefined })}
          onClick={() => revertEntityOverride.run(contextFor(registries, services, [id]))}
          className="flex h-5 shrink-0 items-center gap-1 rounded-sm px-1.5 text-2xs text-ink-dim enabled:hover:bg-surface-3 enabled:hover:text-ink disabled:opacity-50"
        >
          <RotateCcw size={11} />
          Revert
        </button>
      )}
    </div>
  );
}
