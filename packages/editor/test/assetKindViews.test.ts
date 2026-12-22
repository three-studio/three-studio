import { createAssetId, defaultSettings, type AssetEntry, type AssetKind, type AssetSettings } from '@three-studio/core';
import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { assetFace, openAsset } from '../src/panels/project/face';
import { createEditorRegistries } from '../src/registries';
import { RegistriesContext } from '../src/registriesContext';
import { ServicesContext } from '../src/servicesContext';
import { Contained } from '../src/shell/Contained';
import { builtInRegistries } from './registries';
import { captureConsole, testServices } from './services';

/*
 * The Project panel shows an asset by its kind's view: the filters are the
 * registered kinds, a tile its view's thumbnail or icon and its line, a
 * double-click its view's open. None of it names a kind.
 */

const registries = builtInRegistries();
const services = testServices({ registries });

function asset(kind: AssetKind, path: string, settings: AssetSettings = defaultSettings(registries, kind, path)): AssetEntry {
  return {
    id: createAssetId(),
    name: path.slice(path.lastIndexOf('/') + 1, path.indexOf('.')),
    kind,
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

const markup = (node: ReactNode) =>
  renderToStaticMarkup(
    createElement(RegistriesContext.Provider, { value: registries }, createElement(ServicesContext.Provider, { value: services }, node)),
  );

describe('the kinds’ views', () => {
  it('offer the filters in the order the kinds registered, each by its plural', () => {
    expect(registries.assetKinds.values().map((kind) => kind.plural)).toEqual([
      'Models',
      'Textures',
      'Materials',
      'Physics materials',
      'Prefabs',
      'Shaders',
      'Audio',
      'Scripts',
    ]);
    // Every kernel kind has its view.
    expect(registries.assetKindViews.values().map((view) => view.id).sort()).toEqual(
      registries.assetKinds.values().map((kind) => kind.id).sort(),
    );
  });

  it('draw a texture’s image, an `.hdr`’s icon and a model’s icon', () => {
    expect(markup(assetFace(registries.assetKindViews, services.console, asset('texture', 'assets/textures/Rock.png')).picture)).toMatch(
      /<img src="[^"]*assets\/textures\/Rock\.png\?v=h"/,
    );
    const hdr = markup(assetFace(registries.assetKindViews, services.console, asset('texture', 'assets/textures/Sky.hdr')).picture);
    expect(hdr).not.toContain('<img');
    expect(hdr).toContain('lucide-image');
    expect(markup(assetFace(registries.assetKindViews, services.console, asset('model', 'assets/models/Tree.glb')).picture)).toContain(
      'lucide-box',
    );
  });

  it('say a clip’s length, channels and rate under its name, once its sidecar knows them', () => {
    const fresh = asset('audio', 'assets/audio/Step.wav');
    expect(assetFace(registries.assetKindViews, services.console, fresh).detail).toBeNull();

    const settings = fresh.settings.kind === 'audio' ? { ...fresh.settings, facts: { seconds: 63.4, channels: 1, sampleRate: 44_100 } } : fresh.settings;
    const known = asset('audio', 'assets/audio/Step.wav', settings);
    expect(assetFace(registries.assetKindViews, services.console, known).detail).toBe('1:03 · mono · 44 kHz');
    expect(assetFace(registries.assetKindViews, services.console, asset('model', 'assets/models/Tree.glb')).detail).toBeNull();
  });

  it('open a prefab into Prefab Mode on a double-click, and nothing else', () => {
    const own = testServices({ registries });
    const openPrefab = vi.spyOn(own.documents, 'openPrefab').mockImplementation(() => {});
    const crate = asset('prefab', 'assets/prefabs/Crate.prefab.json');

    openAsset(registries.assetKindViews, own, crate);
    openAsset(registries.assetKindViews, own, asset('model', 'assets/models/Tree.glb'));

    expect(openPrefab.mock.calls).toEqual([[crate.id]]);
  });
});

describe('a kind’s view that throws', () => {
  it('draws its thumbnail contained, its icon to fall back on, and loses its line, said once', () => {
    const views = createEditorRegistries().assetKindViews;
    views.register({
      id: 'shader',
      icon: () => null,
      thumbnail: () => {
        throw new Error('the thumbnail fails on purpose');
      },
      detail: () => {
        throw new Error('the line fails on purpose');
      },
    });
    const own = testServices({ registries });
    const lines = captureConsole(own.console);
    const shader = asset('shader', 'assets/shaders/Glow.wgsl');

    const face = assetFace(views, own.console, shader);
    expect(isValidElement(face.picture) && face.picture.type).toBe(Contained);
    expect(isValidElement(face.picture) && face.picture.props).toMatchObject({ contribution: { kind: 'asset kind', id: 'shader' } });

    expect(face.detail).toBeNull();
    expect(assetFace(views, own.console, shader).detail).toBeNull();
    expect(lines().filter((line) => line.includes('asset kind shader'))).toHaveLength(1);
  });
});
