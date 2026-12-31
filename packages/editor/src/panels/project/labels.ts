import type { AssetSortKey } from '../../services/assets';

export const SORT_LABELS: Record<AssetSortKey, string> = {
  name: 'Name',
  importedAt: 'Date',
  sizeBytes: 'Size',
  kind: 'Type',
};
