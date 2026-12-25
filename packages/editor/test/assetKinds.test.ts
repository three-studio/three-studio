import { defaultSettings, defineAssetKind, fixedId, type AssetEntry, type AssetId, type AssetSettings } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { assetKindMime } from '../src/assets/assetDrag';
import { filterAndSortAssets } from '../src/services/assets';
import { builtInRegistries } from './registries';

/*
 * A kind is matched against what a browser and a person type, and both lower
 * the case: a drag's formats come back lowercased, and the search lowers the
 * query. The kernel's kinds are each one lowercase word; a module's need not be.
 */

declare module '@three-studio/core' {
  interface AssetKinds {
    'sample.cueSheet': { readonly kind: 'sample.cueSheet' };
  }
}

const registries = builtInRegistries();
registries.assetKinds.register(
  defineAssetKind({ id: 'sample.cueSheet', version: 1, label: 'Cues', plural: 'Cues', order: 920, settings: {} }),
);

const INTRO = fixedId('asset', 'intro');
const STONE = fixedId('asset', 'mat-stone');

function asset(id: AssetId, settings: AssetSettings, path: string): AssetEntry {
  return {
    id,
    name: path.slice(path.lastIndexOf('/') + 1, path.indexOf('.')),
    kind: settings.kind,
    path,
    folder: '',
    sizeBytes: 1,
    modifiedAt: 1,
    importedAt: 1,
    hash: 'h',
    settings,
    importedPath: null,
  };
}

describe('an asset kind of two words', () => {
  it('a kind of two words survives a drag and a search', () => {
    const mime = assetKindMime('sample.cueSheet');
    expect(mime).toBe(mime.toLowerCase());

    const intro = asset(INTRO, { kind: 'sample.cueSheet' }, 'assets/cues/Intro.cues');
    const stone = asset(STONE, defaultSettings(registries, 'material'), 'assets/materials/Stone.material.json');
    const found = filterAndSortAssets({
      kinds: registries.assetKinds,
      manifest: { version: 1, assets: [intro, stone], folders: [], refused: [] },
      query: 't:sample.cuesheet',
      kindFilter: 'all',
      folder: '',
      sortKey: 'name',
      sortAscending: true,
    });

    expect(found.map((entry) => entry.id)).toEqual([INTRO]);
  });
});
