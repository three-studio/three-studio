import type { AssetSortKey } from '../../services/assets';

export const SORT_LABELS: Record<AssetSortKey, string> = {
  name: 'Name',
  importedAt: 'Date',
  sizeBytes: 'Size',
  kind: 'Type',
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
