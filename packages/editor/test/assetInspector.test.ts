import { assertDefined, fixedId, type AssetEntry, type AssetKind, type AssetSettings } from '@three-studio/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as samples from '../../../test/samples/core';
import { sceneWith } from '../../core/test/fixtures';
import { applyAssetSettings, settingsChanged, showsSettings } from '../src/inspector/AssetInspector';
import { assetEntry } from './editRig';
import { sampledRegistries } from './registries';
import { assetsHost, seed, testHost, testServices } from './services';

/*
 * An asset clicked in the Project panel is shown by the Inspector, from what
 * its kind registers: its settings as a draft applied or reverted.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const registries = sampledRegistries();
const BRICK = fixedId('asset', 'tex-brick');

function kindOf(kind: AssetKind) {
  return assertDefined(registries.assetKinds.get(kind), kind);
}

describe('the asset inspected', () => {
  it('is set by a click, which clears the selection, and cleared by a selection', () => {
    const { ui, documents } = testServices({ registries });
    const cube = samples.boxEntity();
    documents.load(sceneWith([cube]), [cube.entity.id]);

    ui.inspectAsset(BRICK);
    expect(ui.store.getState().inspectedAsset).toBe(BRICK);
    expect(documents.selection().isEmpty).toBe(true);

    documents.select([cube.entity.id]);
    expect(ui.store.getState().inspectedAsset).toBeNull();
  });
});

describe("a texture's settings", () => {
  const brick = assetEntry(registries, BRICK, 'texture', 'assets/textures/brick.png');

  /** Its settings, a draft that sharpens it. */
  function sharpened(entry: AssetEntry): AssetSettings {
    const settings = entry.settings;
    if (settings.kind !== 'texture') throw new Error('a texture');
    return { ...settings, anisotropy: 8 };
  }

  it('wait for a change before they can be applied or reverted', () => {
    expect(showsSettings(kindOf('texture'), brick.settings)).toBe(true);
    expect(settingsChanged(brick, brick.settings)).toBe(false);
    expect(settingsChanged(brick, sharpened(brick))).toBe(true);
    // Reverted: the draft is the asset's settings again, a copy or not.
    expect(settingsChanged(brick, structuredClone(brick.settings))).toBe(false);
  });

  it('are applied through the assets service, the reload recorded, under one toast', async () => {
    const sharper = { ...brick, settings: sharpened(brick) };
    const host = assetsHost(
      () => ({ assets: [brick] }),
      (tell) => ({ 'assets:setSettings': () => tell({ entries: [sharper], reloaded: [BRICK] }) }),
    );
    const services = testServices({ registries, host: host.bridge });
    await services.assets.refresh();
    const { count } = services.assets.store.getState().reloads;

    // Whether it was applied: what lets the pane drop its draft.
    expect(await applyAssetSettings(services, brick, sharper.settings)).toBe(true);

    expect(host.invoked).toContainEqual(['assets:setSettings', [brick.path, sharper.settings]]);
    expect(services.assets.byId(BRICK)).toEqual(sharper);
    expect(services.assets.store.getState().reloads.at.get(BRICK)).toBe(count + 1);
    expect(services.notifications.store.getState().toasts.map((toast) => [toast.kind, toast.title])).toEqual([
      ['success', 'Applied settings to brick'],
    ]);
  });

  it('refused, say so in the toast and change nothing', async () => {
    const host = testHost({
      'assets:setSettings': () => {
        throw new Error('anisotropy: must be a whole number');
      },
    });
    const services = testServices({ registries, host: host.bridge });
    seed(services.assets.store, { manifest: { ...services.assets.store.getState().manifest, assets: [brick] } });

    expect(await applyAssetSettings(services, brick, sharpened(brick))).toBe(false);

    expect(services.assets.byId(BRICK)).toBe(brick);
    expect(services.assets.store.getState().reloads.count).toBe(0);
    expect(services.notifications.store.getState().toasts.map((toast) => [toast.kind, toast.title])).toEqual([
      ['error', 'Could not apply settings to brick'],
    ]);
  });
});
