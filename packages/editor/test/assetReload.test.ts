import { assertDefined, fixedId } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { assetEntry } from './editRig';
import { builtInRegistries } from './registries';
import { assetsHost, testServices } from './services';

/* A file the project says has changed, under a URL no page has loaded yet. */

const registries = builtInRegistries();
const BRICKS = fixedId('asset', 'bricks');
const bricks = assetEntry(registries, BRICKS, 'texture', 'assets/bricks.png', 'b1');

describe('a file changed on disk', () => {
  it('is what the page is shown too: a tile, a preview and a field name the file by its hash', async () => {
    const host = assetsHost(() => ({ assets: [bricks] }));
    const { assets } = testServices({ registries, host: host.bridge });
    await assets.refresh();
    const before = assertDefined(assets.resolver.url(BRICKS) ?? undefined, 'the URL');

    host.tell({ entries: [{ ...bricks, hash: 'b2' }], reloaded: [BRICKS] });

    expect(assets.resolver.url(BRICKS)).not.toBe(before);
  });
});
