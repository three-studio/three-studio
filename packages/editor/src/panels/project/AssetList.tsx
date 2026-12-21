import type { AssetEntry } from '@three-studio/core';
import { Folder, FolderOpen, Pencil, Trash2 } from 'lucide-react';
import { deleteFolder, renameFolder, showAssetFile } from '../../commands/assetCommands';
import { contextForAsset } from '../../commands/command';
import { deleteAsset } from '../../commands/assetCommands';
import { useRegistries } from '../../registriesContext';
import { useServices } from '../../servicesContext';
import { setAssetDragPayload } from '../../assets/assetDrag';
import { showInFileManagerLabel } from '../../platform';
import type { AssetSortKey } from '../../services/assets';
import { GENERIC_ASSET_ICON } from '../../assets/kindView';
import { formatBytes } from './labels';
import { tooltip } from '@three-studio/ui';

/**
 * The same assets as a table, for the times a name and a size matter more than
 * a thumbnail.
 *
 * Not memoised, unlike the tiles: this is one component drawing every row, so
 * there is nothing for a memo to spare. It reaches the window's assets for its actions
 * for the same reason they do.
 */
export function AssetList({
  assets,
  folders,
  sortKey,
  revealed,
  inspected,
}: {
  assets: AssetEntry[];
  folders: string[];
  sortKey: AssetSortKey;
  revealed: string | null;
  /** The asset shown in the Inspector. */
  inspected: string | null;
}) {
  const registries = useRegistries();
  const services = useServices();
  const { setSort: onSort, setFolder: onOpenFolder } = services.assets;
  const onRemove = (asset: AssetEntry) =>
    deleteAsset.run(contextForAsset(registries, services, asset.id));
  const columns: readonly { key: AssetSortKey; label: string; className: string }[] = [
    { key: 'name', label: 'Name', className: 'flex-1' },
    { key: 'kind', label: 'Type', className: 'w-16' },
    { key: 'sizeBytes', label: 'Size', className: 'w-16 text-right' },
    { key: 'importedAt', label: 'Imported', className: 'w-20 text-right' },
  ];

  return (
    <div className="text-2xs">
      <div className="flex gap-2 border-b border-line px-2 py-1 text-ink-dim">
        {columns.map((column) => (
          <button
            key={column.key}
            type="button"
            onClick={() => onSort(column.key)}
            className={`${column.className} text-left hover:text-ink ${sortKey === column.key ? 'text-ink' : ''}`}
          >
            {column.label}
          </button>
        ))}
        {/* Reserves the row-action gutter so the columns line up with the rows. */}
        <span className="w-10" />
      </div>

      {folders.map((path) => (
        <div key={path} className="group flex items-center gap-2 px-2 py-1 hover:bg-surface-2">
          <button
            type="button"
            onClick={() => onOpenFolder(path)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            <Folder size={12} className="shrink-0 text-warn" />
            <span className="min-w-0 flex-1 truncate text-ink">{path.split('/').pop()}</span>
          </button>
          <button
            type="button"
            aria-label="Rename folder"
            {...tooltip('Rename folder')}
            onClick={() => void renameFolder(services, path)}
            className="w-5 text-ink-dim opacity-0 hover:text-ink group-hover:opacity-100"
          >
            <Pencil size={11} />
          </button>
          <button
            type="button"
            aria-label="Delete folder"
            {...tooltip('Delete folder')}
            onClick={() => void deleteFolder(services, path)}
            className="w-5 text-ink-dim opacity-0 hover:text-error group-hover:opacity-100"
          >
            <Trash2 size={11} />
          </button>
        </div>
      ))}

      {assets.map((asset) => {
        const Icon = registries.assetKindViews.get(asset.kind)?.icon ?? GENERIC_ASSET_ICON;
        return (
          <div
            key={asset.id}
            draggable
            onDragStart={(event) => setAssetDragPayload(event.dataTransfer, asset)}
            onClick={() => services.ui.inspectAsset(asset.id)}
            ref={(element) => {
              if (asset.id === revealed) element?.scrollIntoView({ block: 'nearest' });
            }}
            className={`group flex cursor-pointer items-center gap-2 px-2 py-1 hover:bg-surface-2 ${
              asset.id === revealed || asset.id === inspected ? 'bg-accent-dim' : ''
            }`}
          >
            <Icon size={12} className="shrink-0 text-ink-muted" />
            <span className="min-w-0 flex-1 truncate text-ink">{asset.name}</span>
            <span className="w-16 truncate text-ink-dim">{registries.assetKinds.get(asset.kind)?.label ?? asset.kind}</span>
            <span className="w-16 text-right text-ink-dim">{formatBytes(asset.sizeBytes)}</span>
            <span className="w-20 text-right text-ink-dim">
              {new Date(asset.importedAt).toLocaleDateString()}
            </span>
            <button
              type="button"
              aria-label={showInFileManagerLabel(services.host.platform)}
              {...tooltip(showInFileManagerLabel(services.host.platform))}
              onClick={() => void showAssetFile(services, asset.path)}
              className="w-5 text-ink-dim opacity-0 hover:text-ink group-hover:opacity-100"
            >
              <FolderOpen size={11} />
            </button>
            <button
              type="button"
              aria-label="Delete asset"
              {...tooltip('Delete asset')}
              onClick={() => onRemove(asset)}
              className="w-5 text-ink-dim opacity-0 hover:text-error group-hover:opacity-100"
            >
              <Trash2 size={11} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
