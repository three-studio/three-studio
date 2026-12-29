import { createEmptyScene } from '@three-studio/core';
import { Box3, Object3D, PerspectiveCamera } from 'three/webgpu';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as samples from '../../../test/samples/core';
import { sampledRegistries } from './registries';
import { testHost, testServices } from './services';

/*
 * The snap steps are Three Studio's settings: three's handles take the
 * person's while Snap is on, none while it is off, and a step changed in
 * another window takes at once.
 */

const registries = sampledRegistries();

// `RotationReadout` asks for a canvas in its constructor; see gizmoVisibility.test.ts.
beforeAll(() => {
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => null }) });
});

const { GizmoController } = await import('../src/viewport/GizmoController');
const { addEntity } = await import('../src/commands/sceneCommands');
const { Selection } = await import('../src/state/selection');

/** The steps three's handles hold: mirrored onto the gizmo, the helper's first child, by three itself. */
function snaps(gizmo: InstanceType<typeof GizmoController>): readonly unknown[] {
  const handles = gizmo.helper.children[0];
  if (handles === undefined) return [];
  return [
    'translationSnap' in handles ? handles.translationSnap : undefined,
    'rotationSnap' in handles ? handles.rotationSnap : undefined,
    'scaleSnap' in handles ? handles.scaleSnap : undefined,
  ];
}

async function setUp() {
  const host = testHost({ 'settings:application': { 'editor.snap.move': 0.25, 'editor.snap.rotate': Math.PI / 4 } });
  const services = testServices({ registries, host: host.bridge });
  await services.settings.load();
  services.documents.load(createEmptyScene());
  const cube = samples.boxEntity();
  addEntity(services.documents, cube);
  const selection = Selection.of([cube.entity.id], services.documents.expanded().scene);
  const gizmo = new GizmoController(registries, services.documents, services.settings, new PerspectiveCamera(), null);
  const tools = { ...services.viewport.store.getState(), gizmo: 'translate' as const };
  const frame = (snapEnabled: boolean) => gizmo.update(selection, () => new Object3D(), new Box3(), { ...tools, snapEnabled });
  return { host, gizmo, frame };
}

describe('the gizmo’s snap steps', () => {
  it('are the settings’ while Snap is on, and none while it is off', async () => {
    const { gizmo, frame } = await setUp();

    frame(true);
    expect(snaps(gizmo)).toEqual([0.25, Math.PI / 4, 0.1]);
    frame(false);
    expect(snaps(gizmo)).toEqual([null, null, null]);
  });

  it('change at once when the settings do, and stay off while Snap is', async () => {
    const { host, gizmo, frame } = await setUp();
    frame(true);

    host.fire('settings:changed', { 'editor.snap.move': 2 });
    expect(snaps(gizmo)).toEqual([2, Math.PI / 12, 0.1]);

    frame(false);
    host.fire('settings:changed', { 'editor.snap.move': 3 });
    expect(snaps(gizmo)).toEqual([null, null, null]);
  });
});
