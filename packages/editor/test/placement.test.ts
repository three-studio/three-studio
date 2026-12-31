import {
  ASSET_MANIFEST_VERSION,
  assertDefined,
  componentsOf,
  createEmptyScene,
  createEntity,
  defaultSettings,
  emptyManifest,
  findComponent,
  fixedId,
  instancedId,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type EntityId,
  type EntityTemplate,
  prefabKind,
} from '@three-studio/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as samples from '../../../test/samples/core';
import { selectSelection } from '../src/services/documents';
import { close, prefabWith } from '../../core/test/fixtures';
import { acceptsAssetDrag, addEntityInView, placeAsset, placedAt } from '../src/commands/placeEntity';
import { assetKindMime } from '../src/assets/assetDrag';
import type { DropTarget } from '../src/assets/kindView';
import { addEntity } from '../src/commands/sceneCommands';
import { worldPosition } from '../src/commands/transformSpace';
import { currentContext } from '../src/commands/command';
import { ADD_MENU, buildMenu } from '../src/shell/menus';
import { STOP_TO_EDIT } from '../src/state/sceneLock';
import type { MenuEntry, MenuItem } from '@three-studio/ui';
import { sampledRegistries } from './registries';
import { seed, testServices, seedDocuments } from './services';

const registries = sampledRegistries();
const services = testServices({ registries });

/*
 * Where an object added from the menu ends up.
 *
 * There is no canvas under vitest, so `peekViewport()` answers `null` and the
 * placement point stays at the origin. That is the half of the behaviour these
 * tests can reach; the viewport's own half is a three-line call onto
 * `dropPoint`, whose two pieces are covered by `picking.test.ts` and
 * `dropPlane.test.ts`.
 */

const selection = () => selectSelection(services.documents.store.getState());
/** An asset dropped, on the view at a point or on the Hierarchy under a parent. */
const drop = (assetId: AssetId, at: DropTarget) => placeAsset(registries.assetKindViews, currentContext(registries, services), assetId, at);
/** The entity a drop selected. */
const placed = () => assertDefined(selection()[0], 'the entity a drop selected');
const toasts = () => services.notifications.store.getState().toasts;
const play = () => services.play.play();
const stop = () => services.play.stop();
const { manifest: realManifest } = services.assets.store.getState();
const realPrefabs = services.assets.library(prefabKind).documents;

beforeEach(() => {
  stop();
  services.notifications.clear();
  services.documents.load(createEmptyScene());
  services.documents.select([]);
});

afterEach(() => {
  stop();
  seed(services.assets.store, { manifest: realManifest });
  seedDocuments(services.assets, prefabKind, realPrefabs);
  vi.restoreAllMocks();
});

/** A box resting on the ground, half of it above its own origin. */
function resting(): EntityTemplate {
  const box = samples.boxEntity();
  box.entity.transform.position = [0, 0.5, 0];
  return box;
}

describe('the transform a template needs to land on a point', () => {
  it('reads the default position as an offset from that point', () => {
    const placed = placedAt(resting().entity.transform, [10, 0, 5]);

    // The 0.5 is the box resting on the surface, not a place it wanted to be.
    close(placed.position, [10, 0.5, 5]);
  });

  it('keeps an offset to the side as one', () => {
    const eye = samples.eyeEntity();
    eye.entity.transform.position = [0, 2, 8];

    // (0, 2, 8) means "two up and eight back from what I am looking at".
    close(placedAt(eye.entity.transform, [0, 0, -20]).position, [0, 2, -12]);
  });

  it('leaves rotation and scale alone', () => {
    // A slab is flat and a sun is angled wherever they are put; only the
    // position is a place.
    const slab = samples.boxEntity();
    slab.entity.transform.rotation = [-Math.PI / 2, 0, 0];
    slab.entity.transform.scale = [4, 4, 0.1];
    const placed = placedAt(slab.entity.transform, [7, -3, 7]);

    close(placed.rotation, [-Math.PI / 2, 0, 0]);
    close(placed.scale, [4, 4, 0.1]);
    close(placed.position, [7, -3, 7]);
  });
});

/** The id the Add menu gives an entity it placed. */
function addedInView(template: EntityTemplate): EntityId {
  return assertDefined(addEntityInView(registries, services, template), 'the entity the Add menu placed');
}

describe('adding from the menu', () => {
  it('goes to the root', () => {
    const id = addedInView(resting());

    expect(services.documents.content().rootOrder).toContain(id);
    expect(services.documents.content().entities.get(id)?.parent).toBeNull();
    close(worldPosition(services.documents.content(), id), [0, 0.5, 0]);
  });

  it('goes to the root even with something selected', () => {
    /*
     * Deliberate, and reversed after trying the other way. Unity parents a new
     * object to the selection and it is the most complained-about thing about
     * its Add menu: a hierarchy nobody asked for, from a selection they had
     * forgotten. Unreal and Blender add at the top; nesting stays a gesture of
     * its own — the hierarchy drag, or Cmd+G.
     */
    const selected = addEntity(services.documents, createEntity('Parent'));
    services.documents.select([selected]);

    const id = addedInView(samples.boxEntity());

    expect(services.documents.content().entities.get(id)?.parent).toBeNull();
    expect(services.documents.content().entities.get(selected)?.children).toEqual([]);
    expect(services.documents.content().rootOrder).toContain(id);
  });

  it('leaves at the origin what asks for no offset', () => {
    const id = addedInView(samples.beaconEntity());

    expect(services.documents.content().entities.get(id)?.transform.position).toEqual([0, 0, 0]);
  });

  it('stays one undo step, selection included', () => {
    const selected = addEntity(services.documents, createEntity('Parent'));
    services.documents.select([selected]);

    const id = addedInView(samples.boxEntity());
    expect(selectSelection(services.documents.store.getState())).toEqual([id]);

    services.documents.undo();

    expect(services.documents.content().entities.get(id)).toBeUndefined();
    expect(selectSelection(services.documents.store.getState())).toEqual([selected]);
  });
});

describe('adding from the menu while the game runs', () => {
  it('is refused, said once, with nothing measured or added', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    play();

    expect(addEntityInView(registries, services, samples.boxEntity())).toBeNull();
    expect(addEntityInView(registries, services, samples.boxEntity())).toBeNull();

    expect(services.documents.content().rootOrder).toEqual([]);
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]!.title).toBe('Stop the game to edit the scene');
    // Refused before the document was asked: its backstop never heard of it.
    expect(error).not.toHaveBeenCalled();

    stop();
    expect(addEntityInView(registries, services, samples.boxEntity())).toEqual(expect.any(String));
  });

  it('greys every row that places, Group included, saying why', () => {
    // Something selected, so Group would act: greyed only for the game's sake.
    services.documents.select([addEntity(services.documents, samples.boxEntity())]);
    const menu = () => buildMenu(registries, ADD_MENU, currentContext(registries, services));
    /** The rows that place something: the leaves, under their headings. */
    const placing = (entries: readonly MenuEntry[]): MenuItem[] =>
      entries.flatMap((entry) => (entry === null ? [] : entry.submenu ? placing(entry.submenu) : [entry]));
    const headings = (entries: readonly MenuEntry[]): MenuItem[] =>
      entries.filter((entry): entry is MenuItem => entry !== null && entry.submenu !== undefined);
    expect(placing(menu()).map(({ label }) => label)).toEqual(expect.arrayContaining(['Box', 'Beacon', 'Eye', 'Group Selection']));

    for (const row of placing(menu())) {
      expect(row.disabled ?? false, row.label).toBe(false);
      expect(row.detail, row.label).toBeUndefined();
    }

    play();
    for (const row of placing(menu())) {
      expect(row.disabled, row.label).toBe(true);
      expect(row.detail, row.label).toBe(STOP_TO_EDIT);
    }
    // A heading opens its submenu, whose rows say why.
    for (const heading of headings(menu())) expect(heading.disabled ?? false, heading.label).toBe(false);
  });
});

const CRATE = fixedId('asset', 'crate');
const HORN = fixedId('asset', 'horn');
const BRICK = fixedId('asset', 'brick');

describe('a drop of an asset', () => {
  const entry = (id: AssetId, kind: AssetKind, name: string): AssetEntry => ({
    id,
    name,
    kind,
    path: `assets/${name}`,
    folder: '',
    sizeBytes: 1,
    modifiedAt: 0,
    importedAt: 0,
    hash: '',
    settings: defaultSettings(registries, kind),
    importedPath: null,
  });

  beforeEach(() => {
    const inside = samples.boxEntity();
    seed(services.assets.store, {
      manifest: {
        version: ASSET_MANIFEST_VERSION,
        refused: [],
        assets: [
          entry(CRATE, 'prefab', 'Crate'),
          entry(HORN, 'sample.signal', 'Horn'),
          entry(BRICK, 'texture', 'Brick'),
        ],
        folders: [],
      },
    });
    seedDocuments(services.assets, prefabKind, new Map([[CRATE, { ...prefabWith('Crate', [inside], inside.entity.id), id: CRATE }]]));
  });

  it('places a prefab as an instance where it was let go, selected inside its undo step', () => {
    const before = addEntity(services.documents, createEntity('Before'));

    drop(CRATE, { point: [1, 2, 3] });

    const id = placed();
    expect(id).not.toBe(before);
    expect(findComponent(services.documents.content(), id, 'prefabInstance')?.assetId).toBe(CRATE);
    expect(assertDefined(services.documents.content().entities.get(id), 'the placed instance').transform.position).toEqual([1, 2, 3]);

    services.documents.undo();
    expect(services.documents.content().entities.get(id)).toBeUndefined();
    expect(selection()).toEqual([before]);

    // The selection was set after the edit, outside its entry, so Redo brought
    // the instance back unselected.
    services.documents.redo();
    expect(selection()).toEqual([id]);
  });

  it('places what its kind’s view makes of it, where it was let go', () => {
    drop(HORN, { point: [4, 0, 0] });
    const beacon = placed();

    expect(findComponent(services.documents.content(), beacon, 'sample.beacon')?.signalId).toBe(HORN);
    expect(assertDefined(services.documents.content().entities.get(beacon), 'the beacon').transform.position).toEqual([4, 0, 0]);
  });

  it('places with an asset whatever type says it comes with it, shaped from what it joins, undone with it', () => {
    const [QUIET, LOUD] = [fixedId('asset', 'quiet'), fixedId('asset', 'loud')];
    const signal = (id: AssetId, level: number): AssetEntry => ({
      ...entry(id, 'sample.signal', id),
      settings: { ...samples.signalKind.create(), level },
    });
    seed(services.assets.store, { manifest: { ...emptyManifest(), assets: [signal(QUIET, 1), signal(LOUD, 2)] } });
    const placedBy = (asset: AssetId) => {
      drop(asset, { parent: null });
      return componentsOf(registries, services.documents.content(), placed());
    };

    expect(placedBy(QUIET)).toMatchObject([{ type: 'sample.beacon' }]);
    expect(placedBy(LOUD)).toMatchObject([{ type: 'sample.beacon' }, { type: 'sample.relay', tuning: { gain: 0.5 } }]);

    // One step takes both back: the entity, and what came with it.
    services.documents.undo();
    expect(services.documents.content().rootOrder).toHaveLength(1);
  });

  it('places nothing for an asset that is not placed, and says nothing', () => {
    // A texture became a model entity pointing at a picture: an entity that
    // could never load anything, and said nothing about why.
    const revision = services.documents.store.getState().scene.revision;

    drop(BRICK, { point: [0, 0, 0] });

    expect(services.documents.content().rootOrder).toEqual([]);
    expect(services.documents.store.getState().scene.revision).toBe(revision);
    expect(toasts()).toEqual([]);
  });

  it('places under a Hierarchy row at its origin, and at the world’s origin on its empty space, one undo step each, selected', () => {
    const parent = addEntity(services.documents, createEntity('Shelf'));
    services.documents.mutate('Move', (draft) => {
      assertDefined(draft.entities.get(parent), 'the shelf').transform.position = [5, 0, 0];
    });

    drop(CRATE, { parent });
    const crate = placed();
    drop(HORN, { parent });
    const beacon = placed();
    drop(HORN, { parent: null });
    const loose = placed();

    const content = services.documents.content();
    expect(assertDefined(content.entities.get(parent), 'the shelf').children).toEqual([crate, beacon]);
    for (const id of [crate, beacon]) {
      expect(assertDefined(content.entities.get(id), 'a child').transform.position).toEqual([0, 0, 0]);
    }
    expect(content.rootOrder).toEqual([parent, loose]);
    expect(assertDefined(content.entities.get(loose), 'the one at the root').transform.position).toEqual([0, 0, 0]);

    services.documents.undo();
    expect(services.documents.content().entities.get(loose)).toBeUndefined();
    expect(selection()).toEqual([beacon]);
  });

  it('is refused under an entity a prefab produced, as a reparent there is', () => {
    const inside = instancedId(fixedId('entity', 'instance'), fixedId('entity', 'node'));
    const revision = services.documents.store.getState().scene.revision;

    drop(HORN, { parent: inside });

    expect(services.documents.store.getState().scene.revision).toBe(revision);
    expect(toasts().map((toast) => toast.title)).toEqual(['Part of a prefab']);
  });

  it('is promised only by a drag of a kind whose view places it', () => {
    const views = registries.assetKindViews;
    for (const kind of ['prefab', 'sample.signal'] as const) expect(acceptsAssetDrag(views, [assetKindMime(kind)])).toBe(true);
    for (const kind of ['texture', 'sample.tuning'] as const) expect(acceptsAssetDrag(views, [assetKindMime(kind)])).toBe(false);
  });

  it('is refused while the game runs, said once', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    play();

    drop(CRATE, { point: [1, 2, 3] });
    drop(HORN, { point: [1, 2, 3] });

    expect(services.documents.content().rootOrder).toEqual([]);
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]!.title).toBe('Stop the game to edit the scene');
    expect(error).not.toHaveBeenCalled();
  });
});
