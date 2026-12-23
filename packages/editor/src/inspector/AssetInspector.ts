import { sameData, type AssetEntry, type AssetKindDefinition, type AssetSettings, type CoreRegistries, type Schema } from '@three-studio/core';
import { ipcErrorMessage } from '../commands/ipcError';
import type { EditorServices } from '../services/services';
import { editLinkedAsset } from './buildInspector';
import { deriveRows } from './derivePane';
import { isSeparator } from './fields';

/*
 * The Inspector of an asset clicked in the Project panel, derived from what its
 * kind registers: a library document that is a schema's values edited as a
 * mesh's linked material is, its settings as a draft applied or reverted, its
 * view's preview. The pane itself is `panels/AssetInspector.tsx`; what it does
 * with an edit is here, where a test reaches it.
 */

/** A kind as the registries hold it. */
type Kind = AssetKindDefinition<AssetSettings, unknown, CoreRegistries>;

/**
 * The schema a kind's documents are the values of — a material's, a physics
 * material's —, whose rows the Inspector shows for the asset; `null` for a kind
 * whose documents are something else (a prefab) or that has none.
 */
export function documentValues(kind: Kind): Schema | null {
  return kind.library?.values ?? null;
}

/** Whether a kind's settings show a row: a material's authoring, read from its file name, shows none. */
export function showsSettings(kind: Kind, settings: AssetSettings): boolean {
  return deriveRows(kind.settings, settings).entries.some((row) => !isSeparator(row));
}

/**
 * One of an asset's document values edited in the Inspector, as a row of a
 * mesh's linked material edits it: during Play tuned, the running game playing
 * it and the file kept as it was; otherwise written to its file on the
 * gesture's last event, one undo step named after the kind and the row.
 */
export function editAssetValue(
  services: Pick<EditorServices, 'documents' | 'play'>,
  kind: Kind,
  asset: AssetEntry,
  row: { readonly path: readonly string[]; readonly label: string },
  value: unknown,
  last: boolean,
): void {
  if (services.documents.locked()) {
    services.play.tuneLinkedAsset(kind.id, asset.id, row.path, value);
    return;
  }
  if (!last) return;
  const values = services.play.tunedAssetValues(kind.id, asset.id);
  if (values === null) return;
  editLinkedAsset(services, { kind: kind.id, assetId: asset.id, path: row.path, values, noun: kind.label.toLowerCase() }, row.label, value);
}

/** Whether a draft differs from the settings an asset was imported with: what Apply and Revert wait for. */
export function settingsChanged(asset: AssetEntry, draft: AssetSettings): boolean {
  return !sameData(asset.settings, draft);
}

/**
 * Applies a draft to an asset, under one toast: a model's re-compression takes
 * as long as its import's, and an Apply that said nothing meanwhile read as one
 * that did nothing. Every window's edit view and running Play load it again from
 * the reload the project tells. Whether it was applied: a refusal is the toast,
 * and the draft is still to be put right.
 */
export async function applyAssetSettings(
  services: Pick<EditorServices, 'assets' | 'notifications'>,
  asset: AssetEntry,
  draft: AssetSettings,
): Promise<boolean> {
  const { notifications } = services;
  const id = notifications.push({ kind: 'progress', title: `Applying settings to ${asset.name}…`, progress: null });
  try {
    await services.assets.setSettings(asset.id, draft);
    notifications.update(id, { kind: 'success', title: `Applied settings to ${asset.name}`, progress: undefined });
    return true;
  } catch (cause) {
    notifications.update(id, {
      kind: 'error',
      title: `Could not apply settings to ${asset.name}`,
      description: ipcErrorMessage(cause),
      progress: undefined,
    });
    return false;
  }
}
