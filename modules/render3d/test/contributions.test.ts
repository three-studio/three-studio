import { assertDefined } from '@three-studio/core';
import { Camera, Lightbulb } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { settingsPages } from '../../../packages/editor/src/settings/pages';
import { addMenuGroups } from '../../../packages/editor/src/shell/addMenu';
import { markerRules } from '../../../packages/editor/src/viewport/overlay/markerStyles';
import { windowRegistries } from './windowRegistries';

const registries = windowRegistries();

/*
 * What a mesh, a model, a light and a camera show in the editor, registered
 * where it was four tables written out type by type, and the three kinds they
 * draw with. Each case below is what one of those tables said the day it went.
 */

const TYPES = ['mesh', 'model', 'light', 'camera'] as const;

describe('the types that draw', () => {
  it('are headed by their label, as each pane used to head itself', () => {
    expect(TYPES.map((type) => registries.components.get(type)?.label)).toEqual(['Mesh', 'Model', 'Light', 'Camera']);
  });

  it('add to the pane derived from their fields where a mesh and a model do, and nothing for the others', () => {
    expect(TYPES.filter((type) => registries.panes.get(type) !== undefined)).toEqual(['mesh', 'model']);
  });

  it('are offered by the Add menu, a submenu each but the model, which comes from its asset', () => {
    const listed = addMenuGroups(registries.addMenu)
      .filter(({ label }) => ['Mesh', 'Model', 'Light', 'Camera'].includes(label))
      .map(({ label, entries }) => ({ label, entries: entries.map((entry) => (entry === null ? null : entry.label)) }));

    expect(listed).toEqual([
      {
        label: 'Mesh',
        entries: [
          'Cube', 'Sphere', 'Plane', 'Capsule', 'Cylinder', null,
          'Circle', 'Ring', 'Torus', 'Torus Knot', null,
          'Tetrahedron', 'Octahedron', 'Dodecahedron', 'Icosahedron',
        ],
      },
      { label: 'Light', entries: ['Directional', 'Point', 'Spot', 'Area', 'Projector', 'Ambient', 'Hemisphere'] },
      { label: 'Camera', entries: ['Perspective', 'Orthographic'] },
    ]);
  });

  it('are ranked in the Hierarchy where they decide a row: a light, then a camera', () => {
    const ranked = [...registries.icons.values()].sort((a, b) => a.order - b.order).filter(({ id }) => TYPES.some((type) => type === id));
    expect(ranked.map(({ id, icon }) => [id, icon])).toEqual([
      ['light', Lightbulb],
      ['camera', Camera],
    ]);
  });
});

describe('their markers and helpers', () => {
  it('rank the camera, then the light, and mark neither a mesh nor a model, which draw geometry of their own', () => {
    expect(markerRules(registries.overlays).markedTypes.filter((marked) => TYPES.some((type) => type === marked))).toEqual(['camera', 'light']);
    expect(TYPES.map((type) => registries.overlays.get(type)?.marker)).toEqual([
      null,
      null,
      { color: 0xffd25e, pixels: 11, order: 2 },
      { color: 0x5eb0ff, pixels: 11, order: 1 },
    ]);
    expect(TYPES.filter((type) => registries.overlays.get(type)?.drawsGeometry)).toEqual(['mesh', 'model']);
  });

  it('give a helper to the two types that annotate, made anew for whoever mounts it', () => {
    const helperOf = (type: (typeof TYPES)[number]) => registries.overlays.get(type)?.helper?.();
    expect(TYPES.map((type) => helperOf(type)?.constructor.name)).toEqual([undefined, undefined, 'LightShape', 'CameraFrustum']);

    const light = assertDefined(registries.overlays.get('light')?.helper, 'the light\'s helper');
    expect(light()).not.toBe(light());
  });
});

describe('the kinds they draw with', () => {
  it('are filters of the Project panel where they stood, each with its view', () => {
    expect(registries.assetKinds.values().map((kind) => kind.plural)).toEqual(['Models', 'Textures', 'Materials', 'Prefabs', 'Shaders']);
    for (const kind of ['model', 'material', 'shader'] as const) expect(registries.assetKindViews.get(kind), kind).toBeDefined();
  });
});

describe('what a project says of its rendering', () => {
  it('ends with the size of a shadow map and with the batches, under the rows of the kernel, none of which is a section', () => {
    const rows = settingsPages(registries).find(({ label }) => label === 'Rendering')?.rows ?? [];
    expect(rows.map((row) => (row.kind === 'section' ? row.title : row.setting.field.label)).slice(-3)).toEqual([
      'Exposure',
      'Shadow map size',
      'Batching',
    ]);
  });
});
