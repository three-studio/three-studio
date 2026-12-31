import {
  createEntity,
  defaultSettings,
  emptyManifest,
  fixedId,
  writeDocument,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type PrefabDoc,
  prefabKind,
} from '@three-studio/core';
import { describe, expect, it, vi } from 'vitest';
import * as samples from '../../../test/samples/core';
import { prefabWith } from '../../core/test/fixtures';
import { deleteAsset, newFolder } from '../src/commands/assetCommands';
import { contextForAsset, currentContext } from '../src/commands/command';
import { reloadedSince, remapFolder } from '../src/services/assets';
import { sampledRegistries } from './registries';
import { assetsHost, lateAssets, testHost, testServices, type HeldAssets } from './services';

const registries = sampledRegistries();

const FAST = fixedId('asset', 'tuning-fast');
const SLOW = fixedId('asset', 'tuning-slow');
const STONE = fixedId('asset', 'tex-stone');
const CRATE = fixedId('asset', 'prefab-crate');

function asset(id: AssetId, kind: AssetKind, path: string): AssetEntry {
  return {
    id,
    name: path.slice(path.lastIndexOf('/') + 1, path.indexOf('.')),
    kind,
    path,
    folder: path.slice('assets/'.length, path.lastIndexOf('/')),
    sizeBytes: 1,
    modifiedAt: 1,
    importedAt: 1,
    hash: 'h',
    settings: defaultSettings(registries, kind, path),
    importedPath: null,
  };
}

/** A prefab filed under `CRATE`, as the main process reads one: it carries the id it is filed under. */
function crate(name = 'Crate'): PrefabDoc {
  const root = samples.boxEntity();
  return { ...prefabWith(name, [root], root.entity.id), id: CRATE };
}

const crateEntry = asset(CRATE, 'prefab', 'assets/prefabs/Crate.prefab.json');

const tuningText = (gain = 1) => writeDocument(registries, samples.tuningKind, { ...samples.tuningOf(null), gain });

/** The text a prefab's file holds. */
const crateText = (prefab: PrefabDoc) => writeDocument(registries, prefabKind, prefab);

/** A project of one tuning and one prefab. */
function slowAndCrate() {
  return {
    assets: [asset(SLOW, 'sample.tuning', 'assets/tunings/Slow.tuning.json'), crateEntry],
    documents: { 'sample.tuning': { [SLOW]: tuningText(0.2) }, prefab: { [CRATE]: crateText(crate()) } },
  };
}

/** A window open on a project that holds `held`, where a delete is told as the main process tells it. */
async function windowOn(held: HeldAssets) {
  const host = assetsHost(
    () => held,
    (tell) => ({
      'assets:remove': (path: string) => tell({ removed: (held.assets ?? []).filter((entry) => entry.path === path).map(({ id }) => id) }),
    }),
  );
  const services = testServices({ registries, host: host.bridge });
  await services.assets.refresh();
  expect(services.assets.store.getState().error).toBeNull();
  return { ...services, host };
}

/*
 * The manifest crosses the bridge with each asset's settings as JSON, since the
 * preload activates nothing; the window reads them by their kind with its own
 * registries. One its kind refuses — a defect, the main having read it already
 * — joins the files named at open rather than leaving the window with nothing.
 */
describe('the manifest a window reads', () => {
  it("decodes each asset's settings by its kind, and names one its kind refuses", async () => {
    const BRICK = fixedId('asset', 'tex-brick');
    const brick = asset(BRICK, 'texture', 'assets/textures/brick.png');
    const broken = { ...asset(STONE, 'texture', 'assets/textures/stone.png'), settings: { ...brick.settings, anisotropy: 'lots' } };
    const { assets, host } = await windowOn({ assets: [brick, broken] });
    const refused = () =>
      assets.store
        .getState()
        .manifest.refused.map((file) => [file.path, file.diagnostics.map((fault) => fault.path.join('.'))]);

    expect(assets.store.getState().manifest.assets).toEqual([brick]);
    expect(refused()).toEqual([['assets/textures/stone.png', ['settings.anisotropy']]]);

    // As a delta tells one, too: the entry it replaced is not kept as if it still read.
    host.tell({ entries: [{ ...broken, id: BRICK, path: brick.path }] });
    expect(assets.store.getState().manifest.assets).toEqual([]);
    expect(refused()).toEqual([
      ['assets/textures/stone.png', ['settings.anisotropy']],
      ['assets/textures/brick.png', ['settings.anisotropy']],
    ]);
  });
});

/*
 * Settings applied to an asset replace its entry and are recorded as a reload,
 * by count: the cache forgets the asset as the store says so — before any
 * frame of the edit view or Play, following the same count, mounts again what
 * names it and takes a hold that would otherwise be answered by the old load.
 */
describe('settings applied to an asset', () => {
  it('replace its entry, record its reload, and have the cache forget it at once', async () => {
    const BRICK = fixedId('asset', 'tex-brick');
    const brick = asset(BRICK, 'texture', 'assets/textures/brick.png');
    const sharper = { ...brick, settings: { ...brick.settings, anisotropy: 8 } };
    const host = assetsHost(
      () => ({ assets: [brick, crateEntry] }),
      (tell) => ({ 'assets:setSettings': () => tell({ entries: [sharper], reloaded: [BRICK] }) }),
    );
    const { assets, project } = testServices({ registries, host: host.bridge });
    await assets.refresh();
    const unmoved = assets.byId(CRATE);
    const { count } = assets.store.getState().reloads;
    const invalidate = vi.spyOn(project.cache, 'invalidate');

    await assets.setSettings(BRICK, sharper.settings);

    expect(host.invoked).toContainEqual(['assets:setSettings', [brick.path, sharper.settings]]);
    expect(assets.byId(BRICK)).toEqual(sharper);
    expect(assets.byId(CRATE)).toBe(unmoved);
    expect(invalidate.mock.calls).toEqual([[BRICK]]);
    const { reloads } = assets.store.getState();
    expect(reloads.count).toBe(count + 1);
    expect([...reloadedSince(reloads, count)]).toEqual([BRICK]);
    expect(reloadedSince(reloads, reloads.count).size).toBe(0);
  });
});

/*
 * A scene may be drawn before the window knows an asset it names: while a
 * project opened for the first time makes the copies of its large files, after a
 * pull whose model is told once its copy is made, until a file taken away comes
 * back. What was drawn without it is what loads it then.
 */
describe('an asset that comes', () => {
  it('is one to load again, in the first list or later; a document is not, which its library tells', async () => {
    const [BRICK, SAND] = [fixedId('asset', 'tex-brick'), fixedId('asset', 'tex-sand')];
    const sand = asset(SAND, 'texture', 'assets/textures/sand.png');
    const { assets, host } = await windowOn({ ...slowAndCrate(), assets: [crateEntry, asset(BRICK, 'texture', 'assets/textures/brick.png')] });
    const loadedAgain = (change: Parameters<typeof host.tell>[0]): AssetId[] => {
      const { count } = assets.store.getState().reloads;
      host.tell(change);
      return [...reloadedSince(assets.store.getState().reloads, count)];
    };

    expect([...reloadedSince(assets.store.getState().reloads, 0)]).toEqual([BRICK]);
    expect(loadedAgain({ entries: [sand] })).toEqual([SAND]);
    expect(loadedAgain({ entries: [{ ...sand, path: 'assets/dunes/sand.png', folder: 'dunes' }] })).toEqual([]);
    expect(loadedAgain({ removed: [SAND] })).toEqual([]);
    expect(loadedAgain({ entries: [sand] })).toEqual([SAND]);
    expect(
      loadedAgain({ entries: [asset(FAST, 'sample.tuning', 'assets/Fast.tuning.json')], documents: { 'sample.tuning': { [FAST]: tuningText() } } }),
    ).toEqual([]);
  });
});

/*
 * Two things point at a folder while it is being renamed — the Project panel's
 * current folder and the import dialog's destination — and neither is allowed
 * to end up naming something that is no longer there.
 */
describe('remapFolder', () => {
  it('follows the folder itself', () => {
    expect(remapFolder('models', 'models', 'meshes')).toBe('meshes');
  });

  it('follows a descendant', () => {
    expect(remapFolder('models/props/crates', 'models', 'meshes')).toBe('meshes/props/crates');
  });

  it('follows a folder renamed in place', () => {
    expect(remapFolder('models/props', 'models/props', 'models/furniture')).toBe('models/furniture');
  });

  it('leaves an unrelated folder alone', () => {
    expect(remapFolder('textures', 'models', 'meshes')).toBe('textures');
  });

  it('does not match a sibling that merely starts with the same text', () => {
    // The trap a bare `startsWith` falls into: renaming `models` would drag the
    // browser out of `models-old`, which nothing touched.
    expect(remapFolder('models-old', 'models', 'meshes')).toBe('models-old');
    expect(remapFolder('models-old/props', 'models', 'meshes')).toBe('models-old/props');
  });

  it('falls back to the parent when the folder is removed', () => {
    expect(remapFolder('models/props', 'models/props', null)).toBe('models');
    expect(remapFolder('models', 'models', null)).toBe('');
  });

  it('leaves everything alone when the root is named', () => {
    // The root cannot be renamed or removed, and treating `''` as a prefix
    // would rewrite every path in the project.
    expect(remapFolder('models/props', '', 'meshes')).toBe('models/props');
  });
});

/*
 * A delta names what left by its id alone, and each library is this window's to
 * keep in step with it: Play, a launch and the Inspector read them.
 */
describe('deleting an asset', () => {
  it('a deleted asset leaves the table it was read into, so nothing is built with it any more', async () => {
    const fast = asset(FAST, 'sample.tuning', 'assets/tunings/Fast.tuning.json');
    const slow = asset(SLOW, 'sample.tuning', 'assets/tunings/Slow.tuning.json');
    const { assets } = await windowOn({
      assets: [fast, slow, crateEntry],
      folders: ['prefabs', 'tunings'],
      documents: { prefab: { [CRATE]: crateText(crate()) }, 'sample.tuning': { [FAST]: tuningText(), [SLOW]: tuningText() } },
    });

    await assets.remove(fast.path);
    expect(assets.library(samples.tuningKind).documents).toEqual(new Map([[SLOW, samples.tuningOf(null)]]));
    expect([...assets.library(prefabKind).documents.keys()]).toEqual([CRATE]);

    await assets.remove(crateEntry.path);
    expect(assets.library(prefabKind).documents).toEqual(new Map());
    expect(assets.store.getState().manifest.assets.map((entry) => entry.id)).toEqual([SLOW]);
  });
});

/*
 * `byId` answers from a map built at the first lookup after the manifest
 * changes: the Hierarchy asks it for every asset each row on screen names. An
 * index that outlived its manifest would mark a deleted asset as present.
 */
describe('an asset by its id', () => {
  it('follows the manifest: a removed entry answers nothing, a listed one its entry', async () => {
    const fast = asset(FAST, 'sample.tuning', 'assets/tunings/Fast.tuning.json');
    const slow = asset(SLOW, 'sample.tuning', 'assets/tunings/Slow.tuning.json');
    const { assets, host } = await windowOn({ assets: [fast, slow] });

    expect(assets.byId(FAST)).toEqual(fast);
    expect(assets.byId(STONE)).toBeUndefined();

    await assets.remove(fast.path);
    expect(assets.byId(FAST)).toBeUndefined();
    expect(assets.byId(SLOW)).toEqual(slow);

    host.tell({ entries: [crateEntry] });
    expect(assets.byId(CRATE)).toEqual(crateEntry);
  });
});

describe('deleting an asset', () => {
  it('names each document that uses it by its kind’s label, a module’s as the kernel’s', async () => {
    const SIGNAL = fixedId('asset', 'signal');
    const relay = createEntity('Relay', [{ ...samples.relayType.create(), tuningId: SLOW, tuning: samples.tuningOf(SIGNAL) }]);
    const services = await windowOn({
      assets: [
        asset(SIGNAL, 'sample.signal', 'assets/signals/a.signal'),
        asset(SLOW, 'sample.tuning', 'assets/tunings/Slow.tuning.json'),
        crateEntry,
      ],
      documents: {
        'sample.tuning': { [SLOW]: writeDocument(registries, samples.tuningKind, samples.tuningOf(SIGNAL)) },
        prefab: { [CRATE]: crateText({ ...prefabWith('Crate', [relay], relay.entity.id), id: CRATE }) },
      },
    });

    deleteAsset.run(contextForAsset(registries, { ...services, host: services.host.bridge }, SIGNAL));

    const asked = services.dialogs.store.getState().confirm;
    expect(asked?.message).toContain('2 things in this project use it.');
    expect(asked?.details).toEqual(['Prefab · Crate', 'Tuning · Slow']);
    services.dialogs.cancel();
  });
});

/*
 * The Project panel's New buttons: commands, so the palette makes the same thing
 * in the same place — the folder the panel has open, where an import lands too.
 */
describe('what the Project panel makes', () => {
  it('is made in the folder it has open, the project’s own at the top', async () => {
    const host = assetsHost(
      () => ({ folders: ['props'] }),
      (tell) => ({ 'assets:createFolder': (path: string) => ({ number: tell({ folders: ['props', path] }), folder: path }) }),
    );
    const services = testServices({ registries, host: host.bridge });
    await services.assets.refresh();

    for (const [folder, made] of [['props', 'props/Crates'], ['', 'Crates']] as const) {
      services.assets.setFolder(folder);
      newFolder.run(currentContext(registries, services));
      services.dialogs.submit('Crates');
      await vi.waitFor(() => expect(host.invoked.at(-1)).toEqual(['assets:createFolder', [made]]));
    }
  });
});

/*
 * The documents expand instances from the service's own prefab table, read
 * where it stands: nothing is pushed. A move that forgot to push used to leave
 * the hierarchy and the viewport drawing a prefab as it was before an edit, or
 * one already deleted.
 */
describe('the prefab table the documents read', () => {
  const held = () => ({ assets: [crateEntry], folders: ['prefabs'], documents: { prefab: { [CRATE]: crateText(crate()) } } });

  it('is the service’s once the project is read', async () => {
    const { assets, documents } = await windowOn(held());

    expect(documents.composed().prefabs).toBe(assets.library(prefabKind).documents);
    expect(documents.composed().prefabs.get(CRATE)?.name).toBe('Crate');
  });

  it('is the service’s after a prefab is saved, here or in another window', async () => {
    const { assets, documents, host } = await windowOn(held());

    host.tell({ documents: { prefab: { [CRATE]: crateText(crate('Barrel')) } } });

    expect(documents.composed().prefabs).toBe(assets.library(prefabKind).documents);
    expect(documents.composed().prefabs.get(CRATE)?.name).toBe('Barrel');
  });

  it('is the service’s after a prefab is deleted', async () => {
    const { assets, documents } = await windowOn(held());

    await assets.remove(crateEntry.path);

    expect(documents.composed().prefabs).toBe(assets.library(prefabKind).documents);
    expect(documents.composed().prefabs.has(CRATE)).toBe(false);
  });
});

/*
 * Each library kind's documents, held by kind and read by the kind's handle.
 * The edit view and the documents' expansion compare a library by identity
 * every frame: a library replaced only when it changes is what lets a
 * shared material's edit redraw its meshes and leave the prefabs' expansion alone.
 */
describe('the libraries, by kind', () => {
  const project = () => windowOn(slowAndCrate());

  it('are read by the kind’s handle, typed as its documents', async () => {
    const { assets } = await project();

    expect(assets.library(samples.tuningKind).documents.get(SLOW)?.gain).toBe(0.2);
    expect(assets.library(prefabKind).documents.get(CRATE)?.name).toBe('Crate');
  });

  it('replace only the kind a save changed', async () => {
    const { assets, host } = await project();
    const tunings = assets.library(samples.tuningKind);
    const prefabs = assets.library(prefabKind);

    host.tell({ documents: { prefab: { [CRATE]: crateText(crate('Barrel')) } } });

    expect(assets.library(samples.tuningKind)).toBe(tunings);
    expect(assets.library(prefabKind)).not.toBe(prefabs);
    expect(assets.library(prefabKind).documents.get(CRATE)?.name).toBe('Barrel');
  });

  it('keep their identity when a document is written as it was', async () => {
    const { assets, host } = await project();
    const before = assets.store.getState().libraries;

    host.tell({ documents: { 'sample.tuning': { [SLOW]: tuningText(0.2) } } });

    expect(assets.store.getState().libraries).toBe(before);
  });

  it('name a document this build refuses, until it is written as one it reads', async () => {
    const { assets, host } = await project();
    const refused = () => [...assets.library(samples.tuningKind).refused.values()].map((file) => file.path);

    host.tell({ documents: { 'sample.tuning': { [SLOW]: '{"version":99}' } } });
    expect(assets.library(samples.tuningKind).documents.has(SLOW)).toBe(false);
    expect(refused()).toEqual(['assets/tunings/Slow.tuning.json']);

    host.tell({ documents: { 'sample.tuning': { [SLOW]: tuningText(0.2) } } });
    expect(assets.library(samples.tuningKind).documents.has(SLOW)).toBe(true);
    expect(refused()).toEqual([]);
  });
});

/*
 * Electron orders no event against a reply, so a delta may be heard before the
 * snapshot it comes after, and on either side of the reply to the call that made
 * it. Each is applied once and in its order, and a call settles only when what
 * it changed is there to read.
 */
describe('the changes the project tells', () => {
  const named = (name: string) => ({ documents: { prefab: { [CRATE]: crateText(crate(name)) } } });

  it('follow the list, which is said to be on its way until it has landed, or could not be read', async () => {
    const late = lateAssets(slowAndCrate());
    const { assets } = testServices({ registries, host: assetsHost(late.held).bridge });
    expect(assets.listing).toBeNull();

    void assets.refresh();
    const { listing } = assets;
    expect(listing).not.toBeNull();
    late.land();
    await listing;
    expect(assets.byId(CRATE)).toEqual(crateEntry);
    expect(assets.listing).toBeNull();

    const refused = testServices({ registries, host: assetsHost(() => Promise.reject(new Error('EACCES'))).bridge }).assets;
    void refused.refresh();
    await refused.listing;
    expect(refused.store.getState().error).toContain('EACCES');
    expect(refused.listing).toBeNull();
  });

  it('before the snapshot is read wait for it, and the one it already holds is left', async () => {
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const host = testHost({
      'assets:list': async () => {
        await answered;
        return { number: 3, manifest: { ...emptyManifest(), assets: [crateEntry] }, documents: { prefab: { [CRATE]: crateText(crate()) } } };
      },
    });
    const { assets } = testServices({ registries, host: host.bridge });
    const change = { entries: [], removed: [], folders: null, refused: null, documents: {}, reloaded: [] };
    const opened = assets.refresh();

    // Three is in the snapshot: applied on top of it, it would take the crate
    // away again after whatever put it back.
    host.fire('assets:changed', { ...change, number: 3, removed: [CRATE] });
    host.fire('assets:changed', { ...change, number: 4, ...named('Barrel') });
    expect(assets.store.getState().manifest.assets).toEqual([]);

    answer();
    await opened;
    expect(assets.store.getState().manifest.assets).toEqual([crateEntry]);
    expect(assets.library(prefabKind).documents.get(CRATE)?.name).toBe('Barrel');
  });

  it('settle the call that made one whichever comes first, the reply or the delta', async () => {
    let late: () => void = () => undefined;
    const host = assetsHost(slowAndCrate, (tell) => ({
      // Told after the reply has gone: the number is the next one.
      'assets:remove': () => {
        late = () => void tell({ removed: [SLOW] });
        return 2;
      },
    }));
    const { assets } = testServices({ registries, host: host.bridge });
    await assets.refresh();
    let settled = false;

    const removed = assets.remove('assets/tunings/Slow.tuning.json').then(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(false);
    expect(assets.byId(SLOW)).toBeDefined();

    late();
    await removed;
    expect(assets.byId(SLOW)).toBeUndefined();
    // And one already reached waits for nothing.
    await assets.reached(1);
  });

  it('heard twice are applied once', async () => {
    const { assets, host } = await windowOn(slowAndCrate());
    const number = host.tell({ entries: [crateEntry], reloaded: [CRATE] });
    const { reloads } = assets.store.getState();

    host.fire('assets:changed', { number, entries: [], removed: [CRATE], folders: null, refused: null, documents: {}, reloaded: [CRATE] });

    expect(assets.store.getState().reloads).toBe(reloads);
    expect(assets.byId(CRATE)).toEqual(crateEntry);
  });

  // The edit view is built again on `revision`: a document saved at each stop of
  // a slider must not cost that, and a file that came, went or moved must.
  it('move the revision when a file came, went, moved or loads anew, not when a document was saved', async () => {
    const { assets, host } = await windowOn(slowAndCrate());
    const revised = (change: Parameters<typeof host.tell>[0]): number => {
      const before = assets.store.getState().revision;
      host.tell(change);
      return assets.store.getState().revision - before;
    };

    expect(revised({ entries: [{ ...crateEntry, modifiedAt: 2, sizeBytes: 9 }], ...named('Barrel') })).toBe(0);
    expect(revised({ entries: [{ ...crateEntry, path: 'assets/Crate.prefab.json', folder: '' }] })).toBe(1);
    expect(revised({ entries: [asset(FAST, 'sample.tuning', 'assets/Fast.tuning.json')] })).toBe(1);
    expect(revised({ removed: [FAST] })).toBe(1);
    expect(revised({ folders: ['prefabs'] })).toBe(1);
    expect(revised({ reloaded: [CRATE] })).toBe(1);
  });
});

/*
 * The folder browsed is the window's own, and another window may rename or
 * remove it. Left naming a folder that is not there, the panel shows an empty
 * grid no breadcrumb leads out of.
 */
describe('the folder a window browses', () => {
  const held = { folders: ['models', 'models/props', 'models/props/crates'] };

  it('becomes the nearest one left when another window takes it away', async () => {
    const { assets, host } = await windowOn(held);
    assets.setFolder('models/props/crates');

    host.tell({ folders: ['models', 'models/props', 'textures'] });
    expect(assets.store.getState().folder).toBe('models/props');

    host.tell({ folders: ['meshes', 'textures'] });
    expect(assets.store.getState().folder).toBe('');
  });

  it('follows a folder this window renames, to the name the project gave it', async () => {
    const host = assetsHost(
      () => held,
      (tell) => ({
        'assets:renameFolder': () => ({
          number: tell({ folders: ['models', 'models/things 2', 'models/things 2/crates'] }),
          folder: 'models/things 2',
        }),
      }),
    );
    const { assets } = testServices({ registries, host: host.bridge });
    await assets.refresh();
    assets.setFolder('models/props/crates');

    expect(await assets.renameFolder('models/props', 'things')).toBe('models/things 2');
    expect(assets.store.getState().folder).toBe('models/things 2/crates');
  });
});
