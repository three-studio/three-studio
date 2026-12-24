import {
  hasComponent,
  type EntityId,
  type SceneDoc,
  prefabKind,
} from '@three-studio/core';
import {
  Box,
  Boxes,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Search,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import { useStore } from 'zustand';
import { contextFor, currentContext } from '../commands/command';
import { acceptsAssetDrag, placeAsset } from '../commands/placeEntity';
import { ASSET_DRAG_MIME, droppedAssetId } from '../assets/assetDrag';
import { rename } from '../commands/editCommands';
import type { HierarchyIcon } from '../components/registry';
import {
  renameEntity,
  reparentSelection,
} from '../commands/sceneCommands';
import { HIERARCHY_ROW_MENU, buildMenu } from '../shell/menus';
import { draggedEntityIds, isBetweenRows, insertionAt, rangeSelection } from './hierarchyGestures';
import {
  decorateRow,
  rowButtonLabel,
  rowButtonResting,
  rowButtonTargets,
  type DecorationContext,
  type RowButton,
} from './hierarchyContributions';
import { buildRows } from './hierarchyRows';
import { ROW_HEIGHT, rowWindow } from './hierarchyWindow';
import { Selection } from '../state/selection';
import { selectSceneName } from '../services/project';
import {
  selectComponentRevision,
  selectSelection,
  selectStructureRevision,
} from '../services/documents';
import { useRegistries } from '../registriesContext';
import { useContributedStores, useServices, useServicesWhile } from '../servicesContext';
import { STOP_TO_EDIT, useSceneLocked } from '../state/sceneLock';
import { ContextMenu, tooltip, type Icon } from '@three-studio/ui';
import { PanelToolbar } from './PanelShell';
import { libraryIn } from '../services/assets';

const DRAG_MIME = 'application/x-studio-entity';
const INDENT_PX = 12;

/**
 * The icon of an entity's row: that of the best-ranked type it carries among
 * those that registered one, and the plain box when it carries none of them.
 *
 * @param ranked The registered icons, best first.
 */
function entityIcon(ranked: readonly HierarchyIcon[], scene: SceneDoc, entityId: EntityId): Icon {
  return ranked.find(({ id }) => hasComponent(scene, entityId, id))?.icon ?? Box;
}

export function HierarchyPanel() {
  const registries = useRegistries();
  const services = useServices();
  // Ranked once for the window: its registries are filled before it draws and
  // never change, and this is asked for every row of a list four thousand long.
  const rankedIcons = useMemo(
    () => [...registries.icons.values()].sort((a, b) => a.order - b.order),
    [registries],
  );
  // The same for what marks a row and the buttons it carries. A button whose
  // command this build lacks — a module's, absent — is not drawn.
  const decorations = registries.hierarchyDecorations.values();
  const buttons = useMemo(
    () => registries.rowButtons.values().filter((button) => registries.commands.get(button.command) !== undefined),
    [registries],
  );
  /*
   * Structure, not the scene.
   *
   * Subscribing to `scene` re-ran this whole panel on every mutation — so
   * dragging one cube rebuilt two thousand rows sixty times a second to produce
   * an identical list. `structureRevision` moves only when something that is
   * *listed* changes: an entity added, removed, renamed, hidden, reparented.
   */
  const { documents } = services;
  const structureRevision = useStore(documents.store, selectStructureRevision);
  // Followed, not read: what the decorations are asked again at. A component
  // edit can break or mend a row — choosing a joint's Connected Body again
  // clears its mark at once —, and so can what the project holds, which no
  // document change says: deleting an asset breaks the rows that name it. So can
  // a module's own state, which its decorations and buttons read.
  useStore(documents.store, selectComponentRevision);
  useStore(services.assets.store, (s) => s.revision);
  useContributedStores();
  // Subscribed to, not just read: editing a prefab asset changes what this tree
  // shows without changing a single entity in the document. The project's
  // table, which is what the document's instances expand from.
  const prefabs = useStore(services.assets.store, (s) => libraryIn(s, prefabKind).documents);
  const selection = useStore(documents.store, selectSelection);
  const setSelection = documents.select;
  // One value for the whole render, memoised on `(ids, scene)`: `has()` is asked
  // once per row, and rebuilding a Set per row is the cost this removes.
  const expanded = documents.expanded().scene;
  const selected = documents.selection();

  const [collapsed, setCollapsed] = useState<ReadonlySet<EntityId>>(new Set());
  const [filter, setFilter] = useState('');
  // The store's, not this panel's: a command has to be able to start a rename,
  // and only something outside the panel can be reached from a menu, a key or a
  // palette. See the ui service's `renaming`.
  const renaming = useStore(services.ui.store, (s) => s.renaming);
  const endRename = services.ui.endRename;
  const [dropTarget, setDropTarget] = useState<EntityId | null>(null);
  /** The row a between-rows drop would land above, for the insertion line. */
  const [dropBetween, setDropBetween] = useState<EntityId | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; entityId: EntityId } | null>(null);
  /*
   * Read-only while the game runs: nothing edits the scene until Stop. What
   * stays is everything that only reads it — the search, folding, selecting,
   * the scene's settings, the context menu, whose scene-writing rows grey
   * themselves through their commands.
   */
  const locked = useSceneLocked();

  const rows = useMemo(
    () => buildRows(documents.expanded(), collapsed, filter),
    [documents, structureRevision, prefabs, collapsed, filter],
  );

  /* Only the rows that fit are rendered; the arithmetic is `rowWindow`. */
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(0);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setHeight(element.clientHeight));
    observer.observe(element);
    setHeight(element.clientHeight);
    return () => observer.disconnect();
  }, []);

  const { first, last, above, below } = rowWindow(rows.length, scrollTop, height);
  const visibleRows = rows.slice(first, last);
  // What the decorations read, once for the render: they are asked for the rows
  // in the window alone.
  const decorationContext: DecorationContext = { scene: expanded, registries, services };

  /** A row button's click: its command, on the row's entity or on the selection holding it. */
  const runRowButton = (button: RowButton, id: EntityId) => {
    registries.commands.get(button.command)?.run(contextFor(registries, services, rowButtonTargets(button, id, selected)));
  };

  const toggleCollapsed = (id: EntityId) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const onRowClick = (event: MouseEvent, id: EntityId) => {
    if (event.shiftKey) {
      // A range, from whatever was picked last. `null` when either end is off
      // the list — a filter can hide the anchor — and the click is then plain.
      const range = rangeSelection(rows, selected.primary, id);
      if (range) {
        setSelection(range);
        return;
      }
    }
    if (services.shortcuts.keys.hasModifier(event)) {
      setSelection(
        selection.includes(id) ? selection.filter((other) => other !== id) : [...selection, id],
      );
    } else {
      setSelection([id]);
    }
  };

  /** Row actions only — creating objects stays in the Add menu of the menu bar. */
  const openMenu = (event: MouseEvent, entityId: EntityId) => {
    event.preventDefault();
    event.stopPropagation();
    // Right-clicking outside the selection acts on what was clicked, not on a
    // selection the user may have forgotten about.
    if (!selected.has(entityId)) setSelection([entityId]);
    setMenu({ x: event.clientX, y: event.clientY, entityId });
  };

  /**
   * @param index Position among the target's children, for a drop that landed
   *   between two rows rather than on one. Reordering siblings was impossible
   *   before, though `reparentEntity` has always taken an index — the panel
   *   simply never passed one.
   */
  const onDrop = (event: DragEvent, targetId: EntityId | null, index?: number) => {
    event.preventDefault();
    event.stopPropagation();
    setDropTarget(null);
    setDropBetween(null);

    const dragged = event.dataTransfer.getData(DRAG_MIME);
    if (!dragged) {
      // An asset from the Project panel: placed under the row it was let go on,
      // at its origin, or at the root on the empty space — never between rows.
      const assetId = droppedAssetId(event.dataTransfer);
      if (assetId !== null) placeAsset(registries.assetKindViews, currentContext(registries, services), assetId, { parent: targetId });
      return;
    }
    // A drag begun before the press of Play, let go after it: no row can start
    // one during Play, and this one is refused where it lands, and said.
    if (documents.locked()) {
      services.play.refuse();
      return;
    }

    // The whole selection travels, not just the row under the pointer — which is
    // what dragging one of several highlighted rows plainly means. Read as ids:
    // the payload is text, and an empty piece of it names no entity.
    const ids = draggedEntityIds(dragged);
    reparentSelection(documents, services.notifications, Selection.of(ids, documents.expanded().scene), targetId, index);
  };

  return (
    // Delete is handled once, globally, in useShortcuts. A panel-level handler
    // here also caught Backspace bubbling out of the search field and deleted
    // the selection instead of a character.
    <div className="flex h-full w-full flex-col bg-surface-1">
      <PanelToolbar>
        <Search size={12} className="ml-1 shrink-0 text-ink-dim" />
        <input
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Search"
          className="min-w-0 flex-1 bg-transparent px-1 text-2xs text-ink outline-none placeholder:text-ink-dim"
        />
      </PanelToolbar>

      <SceneHeader onDrop={(event) => onDrop(event, null)} />

      <div
        ref={scrollRef}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        className="flex-1 overflow-auto py-1"
        // Dropping on empty space unparents, matching Unity's hierarchy; an
        // asset dropped there is a root at the world's origin.
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => onDrop(event, null)}
      >
        {rows.length === 0 && (
          <p className="px-3 py-2 text-2xs text-ink-dim">
            {filter ? 'No match.' : 'Empty scene — use the Add menu.'}
          </p>
        )}

        {/* Spacers stand in for the rows above and below, so the scrollbar is
            the size the whole tree would be while only what fits is rendered. */}
        {above > 0 && <div style={{ height: above }} />}

        {visibleRows.map((row) => {
          const { entity, depth, hasChildren, instance } = row;
          const Icon = entityIcon(rankedIcons, expanded, entity.id);
          const isSelected = selected.has(entity.id);
          // Reparenting an entity a prefab produced would have to move it in the
          // asset, which is not what dropping it here means. And nothing is
          // reparented during Play.
          const draggable = !locked && instance === null && renaming !== entity.id;
          const decoration = decorateRow(decorations, row, decorationContext);
          const tint = decoration?.tint;
          const problems = decoration?.problems;

          return (
            <div
              key={entity.id}
              // Stable hook for automated checks and future end-to-end tests.
              data-entity-id={entity.id}
              draggable={draggable}
              onDragStart={(event) => {
                // Dragging a row that is part of the selection drags all of it;
                // dragging one outside it drags only that row, as right-clicking does.
                const payload = selected.has(entity.id) ? [...selected.ids] : [entity.id];
                event.dataTransfer.setData(DRAG_MIME, payload.join(' '));
                event.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(event) => {
                if (instance) return;
                const { types } = event.dataTransfer;
                const asset = types.includes(ASSET_DRAG_MIME);
                // An asset its kind cannot place marks no row.
                if (asset && !acceptsAssetDrag(registries.assetKindViews, types)) return;
                event.preventDefault();
                event.stopPropagation();
                const box = event.currentTarget.getBoundingClientRect();
                // An asset goes under the row, as a reparent's "inside": it has
                // no place among siblings to keep.
                const between = !asset && isBetweenRows(event.clientY - box.top, box.height);
                setDropBetween(between ? entity.id : null);
                setDropTarget(between ? null : entity.id);
              }}
              onDragLeave={() => {
                setDropTarget((current) => (current === entity.id ? null : current));
                setDropBetween((current) => (current === entity.id ? null : current));
              }}
              onDrop={(event) => {
                // Inserted where this row sits among its own siblings, under the
                // same parent it has.
                const at =
                  dropBetween === entity.id
                    ? insertionAt(documents.content(), entity.id)
                    : null;
                if (at === null) {
                  onDrop(event, entity.id);
                  return;
                }
                onDrop(event, at.parent, at.index);
              }}
              onClick={(event) => onRowClick(event, entity.id)}
              // Through the command, like the menu entry: the double-click used
              // to walk straight past `can('rename')`.
              onDoubleClick={() => rename.run(contextFor(registries, services, [entity.id]))}
              onContextMenu={(event) => openMenu(event, entity.id)}
              // The height is the windowing's, not a class of its own: `h-6`
              // beside a `ROW_HEIGHT` of 24 was one number in two languages,
              // and the arithmetic is *on* that number — the two parting would
              // not break a layout, it would scroll to the wrong rows.
              style={{ height: ROW_HEIGHT, paddingLeft: 4 + depth * INDENT_PX }}
              // During Play the rows that are not selected go to the dim ink, so
              // the tree reads as one to look at; the selection keeps its
              // highlight, since selecting is still what a click does.
              className={`group flex cursor-pointer items-center gap-1 pr-1 text-2xs ${
                isSelected
                  ? 'bg-accent-dim text-ink'
                  : `${tint === 'prefab' ? (locked ? 'text-prefab/50' : 'text-prefab/75') : locked ? 'text-ink-dim' : 'text-ink-muted'} hover:bg-surface-2`
              } ${dropTarget === entity.id ? 'outline outline-1 -outline-offset-1 outline-accent' : ''} ${
                dropBetween === entity.id ? 'border-t border-accent' : ''
              }`}
            >
              <button
                type="button"
                tabIndex={-1}
                onClick={(event) => {
                  event.stopPropagation();
                  toggleCollapsed(entity.id);
                }}
                className={`flex h-4 w-4 shrink-0 items-center justify-center ${hasChildren ? '' : 'invisible'}`}
              >
                {collapsed.has(entity.id) ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
              </button>

              <Icon size={12} className="shrink-0" />

              {renaming === entity.id ? (
                <input
                  // `preventScroll` rather than `autoFocus`: focusing an
                  // element scrolls every ancestor to reveal it, which is the
                  // same mechanism that moved the shell out of view.
                  ref={(element) => element?.focus({ preventScroll: true })}
                  defaultValue={entity.name}
                  onBlur={(event) => {
                    renameEntity(documents, registries, entity.id, event.target.value);
                    endRename();
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur();
                    if (event.key === 'Escape') endRename();
                    event.stopPropagation();
                  }}
                  className="min-w-0 flex-1 rounded-xs bg-surface-3 px-1 text-ink outline-none"
                />
              ) : (
                <span
                  {...tooltip(problems?.join('. '))}
                  className={`min-w-0 flex-1 truncate ${entity.visible ? '' : 'opacity-45'} ${
                    problems ? 'text-error' : ''
                  }`}
                >
                  {entity.name}
                </span>
              )}

              {/* Shown under the pointer, and in sight while the row's state
                  says so. Greyed during Play, not hidden: a hidden entity's
                  shut eye is how the row says it is hidden. Through each
                  button's command, like the menu's rows: a padlock has to stop
                  the row's buttons too. */}
              {buttons.map((button) => {
                const label = rowButtonLabel(button, row, decorationContext);
                const resting = rowButtonResting(button, row, decorationContext);
                const ButtonIcon = resting ?? button.icon;
                return (
                  <button
                    key={button.id}
                    type="button"
                    tabIndex={-1}
                    disabled={locked}
                    aria-label={label}
                    {...tooltip(label, { hint: locked ? STOP_TO_EDIT : undefined })}
                    onClick={(event) => {
                      event.stopPropagation();
                      runRowButton(button, entity.id);
                    }}
                    className={`shrink-0 ${resting === null ? 'opacity-0 group-hover:opacity-60' : 'opacity-60'} ${
                      button.tone === 'danger' ? 'enabled:hover:text-error' : 'enabled:hover:opacity-100'
                    }`}
                  >
                    <ButtonIcon size={12} />
                  </button>
                );
              })}
            </div>
          );
        })}

        {below > 0 && <div style={{ height: below }} />}
      </div>

      {menu && <RowMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

/**
 * A row's context menu, built from its sections against the row clicked.
 *
 * The context's selection is what the gestures act on — the row, or the
 * selection holding it, since right-clicking one of several highlighted rows
 * plainly means all of them — with the row clicked last, its primary, which the
 * sections ask about: whether it is a prefab's, whether it places one.
 *
 * A component of its own so that, while it is open, following the window's
 * stores renders the menu again and not the whole tree.
 */
function RowMenu({ x, y, entityId, onClose }: { x: number; y: number; entityId: EntityId; onClose: () => void }) {
  const registries = useRegistries();
  const services = useServices();
  useServicesWhile(true);
  const selected = services.documents.selection();
  const targets = selected.has(entityId) ? [...selected.ids.filter((id) => id !== entityId), entityId] : [entityId];
  const items = buildMenu(registries, HIERARCHY_ROW_MENU, contextFor(registries, services, targets));
  return <ContextMenu x={x} y={y} items={items} onClose={onClose} />;
}

/**
 * The scene, above everything in it: the one line of the tree that is not an
 * entity.
 *
 * A row is an entity, with a trash button, a context menu and a drag handle,
 * and the scene is none of those. Scenes have long carried an empty entity
 * called `Scene` at the top of the list: it read as the scene itself, and
 * deleting it changed nothing, because the scene was never in the list. What
 * the scene has of its own is the Inspector's pane with nothing selected, so
 * that is what a click here asks for, and nothing here deletes or renames.
 *
 * Not a row the others are nested under either, the way Unity draws its scene:
 * that costs every line of the tree one indent step to say what this one line
 * already says. The icon sits in the rows' chevron column instead, which puts
 * the name where a root row draws its icon, and the rows read as inside it
 * without moving.
 *
 * Outside the scrolled list, so it stays on screen however long the list grows.
 * It is the way to the scene's settings, and the place to drop an object to
 * bring it back to the root — which the empty space under the rows does too,
 * until the list is long enough to leave none. And `rowWindow` goes on counting
 * rows and nothing else.
 */
function SceneHeader({ onDrop }: { onDrop: (event: DragEvent) => void }) {
  const { project, documents } = useServices();
  const sceneName = useStore(project.store, selectSceneName);
  // With a prefab open the document is the prefab, and so is the list under
  // this line: naming the scene there would name something not on screen.
  const prefabName = useStore(documents.store, (s) => s.prefabs.at(-1)?.name ?? null);
  // Lit exactly when the Inspector shows the scene's pane — the test
  // `InspectorPanel` makes — so the two cannot disagree about what is in front.
  const isSubject = useStore(documents.store, (s) => selectSelection(s).length === 0);
  const clearSelection = () => documents.select([]);
  const [dropping, setDropping] = useState(false);

  const Icon = prefabName === null ? Clapperboard : Boxes;

  return (
    <div
      // Stable hook for automated checks, beside the rows' `data-entity-id`.
      data-scene-header
      {...tooltip(prefabName === null ? 'Scene settings' : undefined)}
      onClick={() => clearSelection()}
      onDragOver={(event) => {
        event.preventDefault();
        setDropping(true);
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(event) => {
        setDropping(false);
        onDrop(event);
      }}
      style={{ height: ROW_HEIGHT }}
      className={`flex shrink-0 cursor-pointer items-center gap-1 border-b border-line pl-1 pr-1 text-2xs text-ink ${
        isSubject ? 'bg-accent-dim' : 'hover:bg-surface-2'
      } ${dropping ? 'outline outline-1 -outline-offset-1 outline-accent' : ''}`}
    >
      {/* The size of a row's chevron button, which is what puts the name over
          the root rows' icons. */}
      <span className="flex h-4 w-4 shrink-0 items-center justify-center">
        <Icon size={12} className={prefabName === null ? undefined : 'text-prefab'} />
      </span>
      <span className="min-w-0 flex-1 truncate">{prefabName ?? sceneName ?? 'Scene'}</span>
    </div>
  );
}
