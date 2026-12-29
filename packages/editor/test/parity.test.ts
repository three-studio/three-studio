import { createEntity, fixedId, noOverrides, type SceneDoc } from '@three-studio/core';
import { AssetCache } from '@three-studio/runtime/assets/AssetCache';
import { inputOf } from '@three-studio/runtime/input/inputOf';
import { Mesh, type Object3D } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { beaconType, boxEntity, boxType, eyeEntity } from '../../../test/samples/core';
import { callsOf } from '../../../test/samples/runtime';
import { sceneWith } from '../../core/test/fixtures';
import { signalFiles, stubFiles } from '../../runtime/test/assetFixtures';
import { EDITOR_OVERLAYS } from '../src/viewport/editorProjection';
import { digestOf, edited, played, type Shared } from './editRig';
import { sampledRegistries } from './registries';

/*
 * The edit view and Play project the same document, and this is what says so.
 *
 * Three modes read one `SceneDoc` — the edit view, Play, and an exported build
 * — and until this file nothing compared any two of them. That is how a project
 * asking for 4096 shadow maps got 4096 in the viewport, 2048 the moment Play was
 * pressed, and 2048 in the build: three answers, no test that could hold them up
 * against each other. That one is fixed; this is what stops the next. What
 * lights and batches are drawn as in both is `features/render3d/parity.test.ts`.
 *
 * **What it does not cover, and cannot:**
 *
 * - *Pixels.* Nothing is drawn here. Two scenes that digest identically can
 *   still render differently if the renderer is configured differently.
 * - *The renderer's own state* — tone mapping, exposure, pixel ratio, MSAA. The
 *   guarantee there is at the type level instead, and it is the stronger one:
 *   `createRenderer` and `SceneBinder` read the same `SettingsValues`, from
 *   one producer per mode, so a mode cannot answer for itself without `tsc`
 *   naming it. A type cannot be skipped the way a test can.
 * - *Timing.* A file or an image arrives whenever it arrives; both sides are
 *   awaited, so this compares two settled scenes, not two races.
 * - *The exported build.* It runs no world here. `packages/project/test/exportBuild.test.ts`
 *   covers the half that can be checked without a browser: that `build.json`
 *   carries `rendering` at all, so the player has the same numbers to read.
 *
 * It runs under `environment: 'node'` like every other test in the repo:
 * `three/webgpu` imports and its objects construct, and neither side asks for a
 * device. What must never appear is a `WebGPURenderer`.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const HORN = fixedId('asset', 'horn');

/** One window's registries, as both modes are handed them. */
const registries = sampledRegistries();

/** A beacon whose signal both modes load. */
const beacon = createEntity('Beacon', [{ ...beaconType.create(), signalId: HORN }]);

/** One of everything the two modes could disagree about: two shapes, two colours, a file, an eye, and what is behind them. */
function fixture(): SceneDoc {
  const slab = createEntity('Slab', [{ ...boxType.create(), size: [4, 0.5, 4], color: '#b58a3c' }]);
  const scene = sceneWith([eyeEntity(true), boxEntity('Crate'), boxEntity('Crate'), slab, beacon]);
  scene.environment = {
    ...scene.environment,
    background: '#101418',
    backgroundIntensity: 0.8,
    environmentIntensity: 1.4,
    fogEnabled: true,
    fogMode: 'exponential',
    fogColor: '#223344',
    fogDensity: 0.02,
  };
  return scene;
}

/** What a window hands both, its one cache among it: the viewport hands Play the files it draws from itself. */
const shared = (): Shared => ({
  registries,
  assets: new AssetCache(registries, { resolver: signalFiles(), idleBudgetBytes: 0 }),
  settings: noOverrides(),
  libraries: new Map(),
});

describe('the edit view and Play project a scene the same way', () => {
  it('differ by the editor overlays and by nothing else', async () => {
    stubFiles();
    const [scene, window] = [fixture(), shared()];

    const view = digestOf((await edited(scene, window)).world);
    const running = digestOf(await played(scene, window));

    // The overlays are the editor's addition, and they are stated rather than
    // discovered — that is what `EDITOR_OVERLAYS` is for. In order, because
    // `createEditorProjection` adds them in that order and a list whose order
    // nothing checks is a list that drifts. Before them is what the drawings of
    // the edit view alone put there: the default lights.
    expect(view.overlays.slice(-EDITOR_OVERLAYS.length)).toEqual([...EDITOR_OVERLAYS]);
    expect(running.overlays).toEqual([]);

    // And then everything else, in one comparison. A field added to the digest
    // is covered by this the day it is added; a field added to a projection and
    // not to the digest is not, which is why the digest names what it reads.
    expect({ ...view, overlays: [] }).toEqual(running);
    // The two crates and the slab, and the beacon's post, whose file landed.
    expect(running.draws).toHaveLength(4);
    expect(running.pools).toEqual({ geometries: 2 });
  });

  it('draws the edit view in a world that builds no subsystem, whose frame is the arena\'s flush', async () => {
    stubFiles();
    const { world } = await edited(fixture(), shared());
    const flush = vi.spyOn(world.binder, 'beginFrame');

    world.frame(1 / 60);

    expect(world.mode).toBe('edit');
    expect([callsOf(world), inputOf(world)]).toEqual([null, null]);
    expect(flush).toHaveBeenCalledTimes(1);
  });
});

/** The first mesh under an entity's container. */
function meshUnder(object: Object3D | undefined): Mesh | null {
  const found = object?.children.find((child) => child instanceof Mesh);
  return found instanceof Mesh ? found : null;
}

describe('the edit view and Play draw from the window’s one cache', () => {
  it('hold one file twice, read once, and draw one geometry', async () => {
    const loads = stubFiles();
    const [scene, window] = [sceneWith([beacon]), shared()];
    const { assets } = window;

    const projection = await edited(scene, window);
    const world = await played(scene, window);

    // Play reads nothing the edit view already holds.
    expect(loads).toHaveLength(1);
    expect(assets.stats).toEqual({ entries: 1, held: 2, idleBytes: 0 });
    const post = meshUnder(projection.binder.getObject(beacon.entity.id));
    expect(post).not.toBeNull();
    expect(meshUnder(world.binder.getObject(beacon.entity.id))?.geometry).toBe(post?.geometry);

    world.dispose();
    expect(assets.stats.held).toBe(1);
    projection.world.dispose();
    expect(assets.stats.held).toBe(0);
  });
});
