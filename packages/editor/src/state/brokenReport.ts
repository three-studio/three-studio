import {
  findBrokenReferences,
  type AssetId,
  type AssetManifest,
  type CoreRegistries,
} from '@three-studio/core';
import type { AssetsService } from '../services/assets';
import type { DocumentsService } from '../services/documents';

/** Every asset id the project holds — materials and prefabs included. */
export function knownAssetIds(manifest: AssetManifest): ReadonlySet<AssetId> {
  return new Set(manifest.assets.map((asset) => asset.id));
}

/** How many are named before the line stops naming them. */
const SHOWN = 5;

/**
 * Says once, on opening a scene, what it points at and cannot find — and again
 * on reverting it to its file, which can bring back what the session had dealt
 * with.
 *
 * There was already a report: `ModelSystem` caught `Unknown model asset` and
 * printed it with a stack, once per entity, as an error. Three barrels from a
 * deleted prop filled the console with three stack traces for a state the delete
 * dialog had announced in advance — and said nothing at all about a missing
 * texture or a missing sky, which throw nothing.
 *
 * One line, at the moment the author can act on it, naming the entities rather
 * than the ids: an id is what the file holds, a name is what the hierarchy
 * shows. `console.warn` because the console service's capture is what puts it
 * in the Console panel, and this belongs beside the rest of what a scene said as
 * it loaded.
 *
 * Once the project's assets are listed, never before: every one of them would be
 * reported as missing. A scene left meanwhile says nothing: the one opened over it
 * says its own.
 */
export async function reportBrokenReferences(
  registries: CoreRegistries,
  { documents, assets }: { readonly documents: DocumentsService; readonly assets: AssetsService },
): Promise<void> {
  const shown = () => documents.store.getState().scene.content.id;
  const opened = shown();
  await assets.listing;
  if (shown() !== opened) return;

  const scene = documents.expanded().scene;
  const broken = findBrokenReferences(registries, scene, knownAssetIds(assets.store.getState().manifest));
  if (broken.length === 0) return;

  const named = broken
    .slice(0, SHOWN)
    .map(({ entityId, assetId }) =>
      entityId === null
        ? `the environment → ${assetId}`
        : `${scene.entities.get(entityId)?.name ?? entityId} → ${assetId}`,
    )
    .join('; ');
  const rest = broken.length > SHOWN ? `, and ${broken.length - SHOWN} more` : '';

  console.warn(
    `[scene] ${broken.length} reference${broken.length === 1 ? '' : 's'} to assets this project ` +
      `does not have: ${named}${rest}. Models draw a placeholder; the rows are marked in the ` +
      `Hierarchy.`,
  );
}
