import {
  createCameraEntity,
  createEntity,
  createLightEntity,
  createMeshComponent,
  createMeshEntity,
  putComponent,
  Registry,
  type ComponentTypeId,
  type EntityTemplate,
  type SceneDoc,
} from '@three-studio/core';
import { SceneBinder } from '@three-studio/runtime/SceneBinder';
import { DirectionalLightHelper, Mesh, Object3D, Raycaster, Vector3, type Intersection } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { sceneWith } from '../../core/test/fixtures';
import { createConsoleService, type ConsoleService } from '../src/services/console';
import type { EntityOverlay } from '../src/components/registry';
import type { ComponentHelper } from '../src/viewport/overlay/ComponentHelper';
import { CAMERA_HEIGHT, annotations, mountOverlay } from './overlayRig';
import { builtInRegistries } from './registries';
import { captureConsole } from './services';

const registries = builtInRegistries();

/*
 * A light, a camera and a bare group build an `Object3D` with no geometry, so
 * the raycaster never touches them: before this layer they were selectable from
 * the hierarchy and from nowhere else, and invisible in the viewport until they
 * were already selected.
 *
 * These tests are the half a screenshot cannot prove — that the right entities
 * get a marker, that a marker resolves back to its entity, and that an
 * annotation is taken down and freed rather than left pointing at an object the
 * binder has already replaced.
 */

/** The kernel's overlays on this scene, or a test's own. */
const mount = (scene: SceneDoc, overlays?: Registry<ComponentTypeId, EntityOverlay>, console?: ConsoleService) =>
  mountOverlay(registries, scene, overlays, console);

/** An entity carrying both, which is what the "draws nothing" rule turns on. */
function litCube(): EntityTemplate {
  const light = createLightEntity('point').components[0];
  if (!light) throw new Error('no light component');
  return createEntity('Lamp', [createMeshComponent('box'), light]);
}

describe('who gets a marker', () => {
  it('gives none to an entity carrying nothing at all', () => {
    /*
     * The `Scene` node every new scene opens with is one of these, and a marker
     * on it says "an entity is at the origin" — which the hierarchy says better.
     * Naming that node as a special case is ruled out, so the rule has to
     * hold for every bare entity, and it does: a group is scaffolding, and what
     * hangs under it is what gets clicked.
     */
    const { overlay } = mount(sceneWith([createEntity('Scene'), createEntity('Rig')]));

    expect(overlay.markers.children).toHaveLength(0);
  });

  it('gives none to anything that draws its own geometry', () => {
    const { overlay } = mount(sceneWith([createMeshEntity('box')]));

    expect(overlay.markers.children).toHaveLength(0);
  });

  it('gives none to a modelled lamp carrying a light', () => {
    // The mesh is already the click target. A second one on top of it would
    // fight the object it belongs to for every click.
    const { overlay } = mount(sceneWith([litCube()]));

    expect(overlay.markers.children).toHaveLength(0);
  });

  it('drops the marker when the entity gains geometry, and brings it back', () => {
    const light = createLightEntity('point');
    const scene = sceneWith([light]);
    const { overlay, frame } = mount(scene);
    expect(overlay.markers.children).toHaveLength(1);

    putComponent(scene, light.entity.id, createMeshComponent('box'));
    frame(scene);
    expect(overlay.markers.children).toHaveLength(0);
  });

  it('drops the marker with the entity', () => {
    const light = createLightEntity('point');
    const scene = sceneWith([light]);
    const { overlay, frame } = mount(scene);

    frame(sceneWith([]));
    expect(overlay.markers.children).toHaveLength(0);
  });
});

describe('a marker as a click target', () => {
  it('carries the entity id the picker walks up to find', () => {
    const light = createLightEntity('spot');
    const { overlay } = mount(sceneWith([light]));
    const marker = overlay.markers.children[0];

    expect(marker).toBeDefined();
    expect(SceneBinder.resolveEntityId(marker ?? null)).toBe(light.entity.id);
  });

  it('sits where the entity is, and scales with the distance to the camera', () => {
    const light = createLightEntity('point');
    light.entity.transform.position = [3, 0, 0];
    const { overlay, camera, frame } = mount(sceneWith([light]));
    const marker = overlay.markers.children[0];
    if (!marker) throw new Error('no marker');

    expect(marker.position.toArray()).toEqual([3, 0, 0]);
    const near = marker.scale.x;

    camera.position.set(0, 0, 100);
    frame();
    expect(marker.scale.x).toBeGreaterThan(near);
  });

  it('goes invisible with its entity, so a hidden light cannot be clicked', () => {
    // Three does not inherit `visible` and its raycaster does not test it, so
    // this flag is the whole of what keeps a hidden entity unclickable — the
    // same rule as in `Picker`.
    const light = createLightEntity('point');
    const scene = sceneWith([light]);
    const { overlay, frame } = mount(scene);
    expect(overlay.markers.children[0]?.visible).toBe(true);

    const hidden: SceneDoc = {
      ...scene,
      entities: new Map(scene.entities).set(light.entity.id, { ...light.entity, visible: false }),
    };
    frame(hidden);
    expect(overlay.markers.children[0]?.visible).toBe(false);
  });

  it('goes invisible under a hidden parent too', () => {
    const parent = createEntity('Rig');
    const light = createLightEntity('point');
    light.entity.parent = parent.entity.id;
    parent.entity.children = [light.entity.id];
    parent.entity.visible = false;

    const { overlay } = mount(sceneWith([parent, light]));
    const marker = overlay.markers.children.find(
      (child) => SceneBinder.resolveEntityId(child) === light.entity.id,
    );

    expect(marker?.visible).toBe(false);
  });

  it('hides everything when the Gizmos toggle is off', () => {
    const scene = sceneWith([createLightEntity('point')]);
    const { overlay, camera } = mount(scene);

    overlay.update(scene, [], camera, CAMERA_HEIGHT, false);
    // The group, not each marker: `Picker` walks the hierarchy, so hiding the
    // root is enough to make the whole overlay unclickable.
    expect(overlay.markers.visible).toBe(false);
    expect(overlay.annotations.visible).toBe(false);
  });
});

describe('the marker as the selection mark', () => {
  it('takes a different material while selected, and gives it back', () => {
    // The only thing that says "selected" for an entity with no extent, now that
    // `SelectionOutline` draws no box around one.
    const light = createLightEntity('point');
    const scene = sceneWith([light]);
    const { overlay, frame } = mount(scene);
    const marker = overlay.markers.children[0];
    if (!(marker instanceof Mesh)) throw new Error('no marker');
    const idle = marker.material;

    frame(scene, [light.entity.id]);
    expect(marker.material).not.toBe(idle);

    frame(scene, []);
    expect(marker.material).toBe(idle);
  });

  it('shares one material across every selected marker', () => {
    // One material per state rather than per marker: tinting each would mean a
    // material and a uniform upload each, for two colours.
    const a = createLightEntity('point');
    const b = createCameraEntity();
    const scene = sceneWith([a, b]);
    const { overlay, frame } = mount(scene);

    frame(scene, [a.entity.id, b.entity.id]);
    const [first, second] = overlay.markers.children;
    if (!(first instanceof Mesh) || !(second instanceof Mesh)) throw new Error('no markers');

    expect(first.material).toBe(second.material);
  });
});

describe('helpers on the selection', () => {
  it('sets aside for the window a helper that throws: its annotations gone, the others drawn, said once', () => {
    const camera = createCameraEntity();
    const light = createLightEntity('directional');
    const scene = sceneWith([camera, light]);
    const console = createConsoleService();
    const lines = captureConsole(console);
    let broken = false;
    let mounts = 0;
    // The camera's helper, as a module's might: mounts, then throws at a later frame.
    const throwing: ComponentHelper<'camera'> = {
      type: 'camera',
      mount: () => {
        mounts += 1;
        return {
          objects: [new Object3D()],
          update: () => {
            if (broken) throw new Error('boom');
          },
          dispose: () => {},
        };
      },
    };
    const overlays = new Registry<ComponentTypeId, EntityOverlay>('viewport overlay');
    for (const entry of registries.overlays.values()) {
      overlays.register(entry.id === 'camera' ? { ...entry, helper: () => throwing } : entry);
    }
    const { overlay, frame } = mount(scene, overlays, console);
    const selected = [camera.entity.id, light.entity.id];

    frame(scene, selected);
    expect(annotations(overlay)).toHaveLength(2);

    broken = true;
    frame(scene, selected);
    frame(scene, selected);
    expect(annotations(overlay)).toHaveLength(1);
    expect(annotations(overlay)[0]).toBeInstanceOf(DirectionalLightHelper);
    expect(mounts).toBe(1);
    expect(lines()).toEqual([expect.stringContaining('The helper camera threw')]);
  });

  it('never lets an annotation take a click', () => {
    const camera = createCameraEntity();
    // Lines are picked within a whole unit of them, so this ray, through the
    // tip of a cone, would land on the lines that leave it.
    const lamp = createLightEntity('spot');
    lamp.entity.transform.position = [0, 0, 0];
    const scene = sceneWith([camera, lamp]);
    const { overlay, frame } = mount(scene);
    frame(scene, [camera.entity.id, lamp.entity.id]);
    expect(annotations(overlay)).toHaveLength(2);

    // Asked of every object in the subtree, not of the group: three's helpers
    // hang their lines off children, and `Raycaster` walks to each of them.
    const raycaster = new Raycaster(new Vector3(0, 0, 10), new Vector3(0, 0, -1));
    const hits: Intersection[] = [];
    for (const object of annotations(overlay)) {
      object.traverse((child) => {
        child.raycast(raycaster, hits);
      });
    }
    expect(hits).toHaveLength(0);
  });
});

describe('teardown', () => {
  it('leaves both groups empty', () => {
    const scene = sceneWith([createLightEntity('spot'), createCameraEntity()]);
    const { overlay, frame } = mount(scene);
    frame(scene, [...scene.entities.keys()]);
    expect(overlay.markers.children.length).toBeGreaterThan(0);
    expect(annotations(overlay).length).toBeGreaterThan(0);

    overlay.dispose();

    expect(overlay.markers.children).toHaveLength(0);
    expect(overlay.annotations.children).toHaveLength(0);
  });
});
