import {
  createEntity,
  createMaterial,
  createMeshEntity,
  createPhysicsMaterial,
  defaultSettings,
  emptyManifest,
  fixedId,
  writeDocument,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type PrefabDoc,
  prefabKind,
  materialKind,
  physicsMaterialKind,
} from '@three-studio/core';
import { SCRIPT_CHANNELS, contributedName } from '@three-studio/host-api';
import { describe, expect, it, vi } from 'vitest';
import * as samples from '../../../test/samples/core';
import { prefabWith } from '../../core/test/fixtures';
import { deleteAsset, newFolder, newPhysicsMaterial, newScript } from '../src/commands/assetCommands';
import { contextForAsset, currentContext, type Command } from '../src/commands/command';
import { reloadedSince, remapFolder } from '../src/services/assets';
import { builtInRegistries } from './registries';
import { assetsHost, testHost, testServices, type HeldAssets } from './services';

const registries = builtInRegistries();
samples.activate(registries);

const RUBBER = fixedId('asset', 'pm-rubber');
const ICE = fixedId('asset', 'pm-ice');
const STONE = fixedId('asset', 'mat-stone');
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
  const root = createMeshEntity('box');
  return { ...prefabWith(name, [root], root.entity.id), id: CRATE };
}

const crateEntry = asset(CRATE, 'prefab', 'assets/prefabs/Crate.prefab.json');

const stoneText = () => writeDocument(registries, materialKind, createMaterial());

/** The text a prefab's file holds. */
const crateText = (prefab: PrefabDoc) => writeDocument(registries, prefabKind, prefab);

/** A project of one material and one prefab. */
function stoneAndCrate() {
  return {
    assets: [asset(STONE, 'material', 'assets/materials/Stone.material.json'), crateEntry],
    documents: { material: { [STONE]: stoneText() }, prefab: { [CRATE]: crateText(crate()) } },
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
    const invalidate = vi.spyOn(project.cache, 'invalidate');

    await assets.setSettings(BRICK, sharper.settings);

    expect(host.invoked).toContainEqual(['assets:setSettings', [brick.path, sharper.settings]]);
    expect(assets.byId(BRICK)).toEqual(sharper);
    expect(assets.byId(CRATE)).toBe(unmoved);
    expect(invalidate.mock.calls).toEqual([[BRICK]]);
    const { reloads } = assets.store.getState();
    expect(reloads.count).toBe(1);
    expect([...reloadedSince(reloads, 0)]).toEqual([BRICK]);
    expect(reloadedSince(reloads, 1).size).toBe(0);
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
    const rubber = asset(RUBBER, 'physicsMaterial', 'assets/physics-materials/Rubber.physics-material.json');
    const ice = asset(ICE, 'physicsMaterial', 'assets/physics-materials/Ice.physics-material.json');
    const stone = asset(STONE, 'material', 'assets/materials/Stone.material.json');
    const physicsText = writeDocument(registries, physicsMaterialKind, createPhysicsMaterial());
    const { assets } = await windowOn({
      assets: [rubber, ice, stone],
      folders: ['materials', 'physics-materials'],
      documents: { material: { [STONE]: stoneText() }, physicsMaterial: { [RUBBER]: physicsText, [ICE]: physicsText } },
    });

    await assets.remove(rubber.path);
    expect(assets.library(physicsMaterialKind).documents).toEqual(new Map([[ICE, createPhysicsMaterial()]]));
    expect(assets.library(materialKind).documents).toEqual(new Map([[STONE, createMaterial()]]));

    await assets.remove(stone.path);
    expect(assets.library(materialKind).documents).toEqual(new Map());
    expect(assets.store.getState().manifest.assets.map((entry) => entry.id)).toEqual([ICE]);
  });
});

/*
 * `byId` answers from a map built at the first lookup after the manifest
 * changes: the Hierarchy asks it for every asset each row on screen names. An
 * index that outlived its manifest would mark a deleted asset as present.
 */
describe('an asset by its id', () => {
  it('follows the manifest: a removed entry answers nothing, a listed one its entry', async () => {
    const rubber = asset(RUBBER, 'physicsMaterial', 'assets/physics-materials/Rubber.physics-material.json');
    const ice = asset(ICE, 'physicsMaterial', 'assets/physics-materials/Ice.physics-material.json');
    const { assets, host } = await windowOn({ assets: [rubber, ice] });

    expect(assets.byId(RUBBER)).toEqual(rubber);
    expect(assets.byId(STONE)).toBeUndefined();

    await assets.remove(rubber.path);
    expect(assets.byId(RUBBER)).toBeUndefined();
    expect(assets.byId(ICE)).toEqual(ice);

    host.tell({ entries: [crateEntry] });
    expect(assets.byId(CRATE)).toEqual(crateEntry);
  });
});

describe('deleting an asset', () => {
  it('names each document that uses it by its kind’s label, a module’s as the kernel’s', async () => {
    const [SIGNAL, SLOW] = [fixedId('asset', 'signal'), fixedId('asset', 'slow')];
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
  /** What `command` asked of the host once its prompt was answered `name`, with `folder` open. */
  async function asked(command: Command, folder: string, name: string): Promise<readonly unknown[]> {
    const host = assetsHost(
      () => ({ folders: ['props'] }),
      (tell) => ({
        'assets:createFolder': (path: string) => ({ number: tell({ folders: ['props', path] }), folder: path }),
        'assets:createDocument': () => tell({}),
        [contributedName(SCRIPT_CHANNELS.create.name)]: () => 'assets/props/Spinner.ts',
      }),
    );
    const services = testServices({ registries, host: host.bridge });
    await services.assets.refresh();
    services.assets.setFolder(folder);
    command.run(currentContext(registries, services));
    services.dialogs.submit(name);
    return vi.waitFor(() => {
      expect(host.invoked).toHaveLength(2);
      return host.invoked[1]?.[1] ?? [];
    });
  }

  it('is made in the folder it has open', async () => {
    expect(await asked(newFolder, 'props', 'Crates')).toEqual(['props/Crates']);
    expect(await asked(newScript, 'props', 'Spinner')).toEqual(['Spinner', 'props']);
    const [kind, name, , , folder] = await asked(newPhysicsMaterial, 'props', 'Ice');
    expect([kind, name, folder]).toEqual(['physicsMaterial', 'Ice', 'props']);
  });

  it('is left to its kind’s own folder at the top, as an import’s Automatic is', async () => {
    expect(await asked(newFolder, '', 'Crates')).toEqual(['Crates']);
    expect(await asked(newScript, '', 'Spinner')).toEqual(['Spinner', '']);
    expect((await asked(newPhysicsMaterial, '', 'Ice')).at(-1)).toBe('');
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
 * material's edit redraw its meshes and leave the prefabs' expansion alone.
 */
describe('the libraries, by kind', () => {
  const project = () => windowOn(stoneAndCrate());

  it('are read by the kind’s handle, typed as its documents', async () => {
    const { assets } = await project();

    expect(assets.library(materialKind).documents.get(STONE)?.roughness).toBe(createMaterial().roughness);
    expect(assets.library(prefabKind).documents.get(CRATE)?.name).toBe('Crate');
    expect(assets.library(physicsMaterialKind).documents.size).toBe(0);
  });

  it('replace only the kind a save changed', async () => {
    const { assets, host } = await project();
    const materials = assets.library(materialKind);
    const prefabs = assets.library(prefabKind);

    host.tell({ documents: { prefab: { [CRATE]: crateText(crate('Barrel')) } } });

    expect(assets.library(materialKind)).toBe(materials);
    expect(assets.library(prefabKind)).not.toBe(prefabs);
    expect(assets.library(prefabKind).documents.get(CRATE)?.name).toBe('Barrel');
  });

  it('keep their identity when a document is written as it was', async () => {
    const { assets, host } = await project();
    const before = assets.store.getState().libraries;

    host.tell({ documents: { material: { [STONE]: stoneText() } } });

    expect(assets.store.getState().libraries).toBe(before);
  });

  it('name a document this build refuses, until it is written as one it reads', async () => {
    const { assets, host } = await project();
    const refused = () => [...assets.library(materialKind).refused.values()].map((file) => file.path);

    host.tell({ documents: { material: { [STONE]: '{"version":99}' } } });
    expect(assets.library(materialKind).documents.has(STONE)).toBe(false);
    expect(refused()).toEqual(['assets/materials/Stone.material.json']);

    host.tell({ documents: { material: { [STONE]: stoneText() } } });
    expect(assets.library(materialKind).documents.has(STONE)).toBe(true);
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
    const host = assetsHost(stoneAndCrate, (tell) => ({
      // Told after the reply has gone: the number is the next one.
      'assets:remove': () => {
        late = () => void tell({ removed: [STONE] });
        return 2;
      },
    }));
    const { assets } = testServices({ registries, host: host.bridge });
    await assets.refresh();
    let settled = false;

    const removed = assets.remove('assets/materials/Stone.material.json').then(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(false);
    expect(assets.byId(STONE)).toBeDefined();

    late();
    await removed;
    expect(assets.byId(STONE)).toBeUndefined();
    // And one already reached waits for nothing.
    await assets.reached(1);
  });

  it('heard twice are applied once', async () => {
    const { assets, host } = await windowOn(stoneAndCrate());
    const number = host.tell({ entries: [crateEntry], reloaded: [CRATE] });
    const { reloads } = assets.store.getState();

    host.fire('assets:changed', { number, entries: [], removed: [CRATE], folders: null, refused: null, documents: {}, reloaded: [CRATE] });

    expect(assets.store.getState().reloads).toBe(reloads);
    expect(assets.byId(CRATE)).toEqual(crateEntry);
  });

  // The edit view is built again on `revision`: a material saved at each stop of
  // a slider must not cost that, and a file that came, went or moved must.
  it('move the revision when a file came, went, moved or loads anew, not when a document was saved', async () => {
    const { assets, host } = await windowOn(stoneAndCrate());
    const revised = (change: Parameters<typeof host.tell>[0]): number => {
      const before = assets.store.getState().revision;
      host.tell(change);
      return assets.store.getState().revision - before;
    };

    expect(revised({ entries: [{ ...crateEntry, modifiedAt: 2, sizeBytes: 9 }], ...named('Barrel') })).toBe(0);
    expect(revised({ entries: [{ ...crateEntry, path: 'assets/Crate.prefab.json', folder: '' }] })).toBe(1);
    expect(revised({ entries: [asset(ICE, 'physicsMaterial', 'assets/Ice.physics-material.json')] })).toBe(1);
    expect(revised({ removed: [ICE] })).toBe(1);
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
