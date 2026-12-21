import type { AssetEntry } from '@three-studio/core';
import { FolderOpen, Folder, Pencil, Trash2 } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import { deleteFolder, renameFolder, showAssetFile } from '../../commands/assetCommands';
import { contextForAsset } from '../../commands/command';
import { deleteAsset } from '../../commands/assetCommands';
import { useRegistries } from '../../registriesContext';
import { useServices } from '../../servicesContext';
import { ASSET_PATH_MIME, setAssetDragPayload } from '../../assets/assetDrag';
import { showInFileManagerLabel } from '../../platform';
import { assetFace, openAsset } from './face';
import { formatBytes } from './labels';
import { tooltip } from '@three-studio/ui';

/**
 * One folder in the grid, and a drop target for an asset dragged onto it.
 *
 * `memo`, and it takes no callbacks — the two go together. A tile handed
 * `onOpen={() => store.setFolder(path)}` is handed a new function on every
 * render of the panel, which is every keystroke in the search box, and `memo`
 * then compares two different functions and re-renders anyway. Reaching the
 * window's assets here costs nothing and is what makes the memo real.
 */
export const FolderTile = memo(function FolderTile({ path }: { path: string }) {
  const services = useServices();
  const { assets } = services;
  const [over, setOver] = useState(false);
  const onOpen = () => assets.setFolder(path);
  const onDropAsset = (assetPath: string) => void assets.move(assetPath, path);
  const name = path.split('/').pop() ?? path;

  // A `div` with a `button` inside rather than one big button: the rename and
  // delete actions are buttons too, and a button inside a button is not markup
  // a browser agrees to lay out.
  return (
    <div
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(ASSET_PATH_MIME)) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        const assetPath = event.dataTransfer.getData(ASSET_PATH_MIME);
        if (assetPath) onDropAsset(assetPath);
      }}
      className={`group relative aspect-square rounded-sm border bg-surface-2 ${
        over ? 'border-accent bg-accent/10' : 'border-line-soft/60 hover:border-accent/60'
      }`}
    >
      <button
        type="button"
        onDoubleClick={onOpen}
        onClick={onOpen}
        className="flex h-full w-full flex-col items-center justify-center gap-1.5 p-1"
      >
        <Folder size={22} strokeWidth={1.25} className="text-warn" />
        <span className="w-full truncate px-1 text-center text-2xs text-ink">{name}</span>
      </button>

      <button
        type="button"
        aria-label="Delete folder"
        {...tooltip('Delete folder')}
        onClick={() => void deleteFolder(services, path)}
        className="absolute right-0.5 top-0.5 rounded-sm bg-surface-2/80 p-1 text-ink-dim opacity-0 hover:text-error group-hover:opacity-100"
      >
        <Trash2 size={11} />
      </button>
      <button
        type="button"
        aria-label="Rename folder"
        {...tooltip('Rename folder')}
        onClick={() => void renameFolder(services, path)}
        className="absolute left-0.5 top-0.5 rounded-sm bg-surface-2/80 p-1 text-ink-dim opacity-0 hover:text-ink group-hover:opacity-100"
      >
        <Pencil size={11} />
      </button>
    </div>
  );
});

/**
 * One asset in the grid.
 *
 * `memo` and no callbacks, for the reason on `FolderTile`: typing in the search
 * box re-renders the panel, and a tile that survives the new filter must not
 * re-render with it. `asset` keeps its identity across a filter change — it
 * comes out of the manifest — so the comparison is cheap and true.
 */
export const AssetTile = memo(function AssetTile({
  asset,
  revealed,
}: {
  asset: AssetEntry;
  revealed: boolean;
}) {
  const registries = useRegistries();
  const services = useServices();
  const onRemove = () => deleteAsset.run(contextForAsset(registries, services, asset.id));
  const { clearRevealed } = services.assets;
  // Scrolled to and flashed, then forgotten: a highlight that stayed would
  // still be there next time the panel opened, meaning nothing.
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!revealed) return;
    ref.current?.scrollIntoView({ block: 'nearest' });
    const timer = setTimeout(clearRevealed, 1600);
    return () => clearTimeout(timer);
  }, [revealed, clearRevealed]);

  const face = assetFace(registries.assetKindViews, services.console, asset);

  return (
    <div
      ref={ref}
      draggable
      onDragStart={(event) => setAssetDragPayload(event.dataTransfer, asset)}
      onDoubleClick={() => openAsset(registries.assetKindViews, services, asset)}
      {...tooltip(
        `${asset.path}\n${formatBytes(asset.sizeBytes)} · imported ${new Date(asset.importedAt).toLocaleDateString()}`,
      )}
      // The hand although a single click does nothing yet: the tile is dragged
      // into the scene and opened with a double-click, and the folder tile
      // beside it, a button, shows the hand too.
      className={`group relative flex aspect-square cursor-pointer flex-col items-center justify-center gap-1.5 overflow-hidden rounded-sm border bg-surface-2 p-1 hover:border-accent/60 ${
        revealed ? 'border-accent ring-1 ring-accent' : 'border-line-soft/60'
      }`}
    >
      {face.picture}
      <span className="w-full truncate px-1 text-center text-2xs text-ink">{asset.name}</span>
      {/*
        What the kind says of the file — a clip's length, read when the import
        dialog decoded it. Absent, the line is simply not drawn: better than a
        confident guess.
      */}
      {face.detail !== null && (
        <span className="w-full truncate px-1 text-center text-2xs text-ink-dim">{face.detail}</span>
      )}

      <button
        type="button"
        aria-label="Delete asset"
        {...tooltip('Delete asset')}
        onClick={onRemove}
        className="absolute right-0.5 top-0.5 rounded-sm bg-surface-2/80 p-1 text-ink-dim opacity-0 hover:text-error group-hover:opacity-100"
      >
        <Trash2 size={11} />
      </button>
      <button
        type="button"
        aria-label={showInFileManagerLabel(services.host.platform)}
        {...tooltip(showInFileManagerLabel(services.host.platform))}
        onClick={() => void showAssetFile(services, asset.path)}
        className="absolute left-0.5 top-0.5 rounded-sm bg-surface-2/80 p-1 text-ink-dim opacity-0 hover:text-ink group-hover:opacity-100"
      >
        {/* Same icon as the list row: one action, one look, wherever it appears. */}
        <FolderOpen size={11} />
      </button>
    </div>
  );
});
