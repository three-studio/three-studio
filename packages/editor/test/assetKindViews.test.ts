import { createAssetId, type AssetKind } from '@three-studio/core';
import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { assetFace, openAsset } from '../src/panels/project/face';
import { createEditorRegistries } from '../src/registries';
import { RegistriesContext } from '../src/registriesContext';
import { ServicesContext } from '../src/servicesContext';
import { Contained } from '../src/shell/Contained';
import { assetEntry } from './editRig';
import { builtInRegistries, sampledRegistries } from './registries';
import { captureConsole, testServices } from './services';

/*
 * The Project panel shows an asset by its kind's view: the filters are the
 * registered kinds, a tile its view's thumbnail or icon and its line, a
 * double-click its view's open. None of it names a kind.
 */

const registries = sampledRegistries();
const services = testServices({ registries });

const asset = (kind: AssetKind, path: string) => assetEntry(registries, createAssetId(), kind, path);
const horn = () => asset('sample.signal', 'assets/signals/Horn.signal');

const markup = (node: ReactNode) =>
  renderToStaticMarkup(
    createElement(RegistriesContext.Provider, { value: registries }, createElement(ServicesContext.Provider, { value: services }, node)),
  );

describe('the kinds’ views', () => {
  it('offer the filters in the order the kinds declare, each by its plural', () => {
    const LISTED = ['Textures', 'Prefabs', 'Signals', 'Tunings', 'Programs'];
    const plurals = registries.assetKinds.values().map((kind) => kind.plural);
    expect(plurals.filter((plural) => LISTED.includes(plural))).toEqual(LISTED);
    // Every kernel kind has its view.
    const kernel = builtInRegistries();
    expect(kernel.assetKindViews.values().map((view) => view.id).sort()).toEqual(kernel.assetKinds.values().map((kind) => kind.id).sort());
  });

  it('draw a texture’s image, and an `.hdr`’s icon', () => {
    expect(markup(assetFace(registries.assetKindViews, services.console, asset('texture', 'assets/textures/Rock.png')).picture)).toMatch(
      /<img src="[^"]*assets\/textures\/Rock\.png\?v=h"/,
    );
    const hdr = markup(assetFace(registries.assetKindViews, services.console, asset('texture', 'assets/textures/Sky.hdr')).picture);
    expect(hdr).not.toContain('<img');
    expect(hdr).toContain('lucide-image');
  });

  it('say the line of the view that gives one, and nothing for one that gives none', () => {
    const views = createEditorRegistries().assetKindViews;
    views.register({ id: 'sample.signal', icon: () => null, detail: ({ name }) => `${name}, 3 lines` });

    expect(assetFace(views, services.console, horn()).detail).toBe('Horn, 3 lines');
    expect(assetFace(registries.assetKindViews, services.console, horn()).detail).toBeNull();
  });

  it('open a prefab into Prefab Mode on a double-click, and nothing else', () => {
    const own = testServices({ registries });
    const openPrefab = vi.spyOn(own.documents, 'openPrefab').mockImplementation(() => {});
    const crate = asset('prefab', 'assets/prefabs/Crate.prefab.json');

    openAsset(registries.assetKindViews, own, crate);
    openAsset(registries.assetKindViews, own, horn());

    expect(openPrefab.mock.calls).toEqual([[crate.id]]);
  });
});

describe('a kind’s view that throws', () => {
  it('draws its thumbnail contained, its icon to fall back on, and loses its line, said once', () => {
    const views = createEditorRegistries().assetKindViews;
    views.register({
      id: 'sample.signal',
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
    const signal = horn();

    const face = assetFace(views, own.console, signal);
    expect(isValidElement(face.picture) && face.picture.type).toBe(Contained);
    expect(isValidElement(face.picture) && face.picture.props).toMatchObject({ contribution: { kind: 'asset kind', id: 'sample.signal' } });

    expect(face.detail).toBeNull();
    expect(assetFace(views, own.console, signal).detail).toBeNull();
    expect(lines().filter((line) => line.includes('asset kind sample.signal'))).toHaveLength(1);
  });
});
