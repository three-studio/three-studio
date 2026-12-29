import {
  createEntity,
  decodeScene,
  serializeScene,
  stableJson,
  type ComponentDoc,
  type Schema,
  unwrap,
} from '@three-studio/core';
import { Boxes, Eye, RadioTower } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import { sceneWith } from '../../core/test/fixtures';
import { activateEditor } from '../src/activate';
import { inspectorSignature } from '../src/inspector/buildInspector';
import { derivedPane } from '../src/inspector/derivePane';
import { paneEntriesFor, unknownTypesOn } from '../src/inspector/panes';
import { createEditorRegistries } from '../src/registries';
import { addMenuGroups } from '../src/shell/addMenu';
import { markerRules } from '../src/viewport/overlay/markerStyles';
import { builtInRegistries, sampledRegistries } from './registries';
import { testServices } from './services';

const registries = sampledRegistries();
const services = testServices({ registries });

/*
 * What each component type shows in the editor is registered, where it was four
 * tables written out type by type: the samples are read here as a feature's
 * types are, and what a feature registers is held by its own tests.
 */

describe('activating the editor', () => {
  const kernel = builtInRegistries();

  it('registers what an instance adds to the pane derived from its fields, its marker and its name', () => {
    expect(kernel.panes.get('prefabInstance')).toBeDefined();
    expect(kernel.overlays.get('prefabInstance')).toMatchObject({ marker: null, helper: null });
    expect(kernel.components.get('prefabInstance')?.label).toBe('Prefab');
  });

  it('registers what every type draws in the viewport, in the order core registers the types', () => {
    expect(kernel.overlays.values().map((overlay) => overlay.id)).toEqual(
      kernel.components.values().map((definition) => definition.id),
    );
  });

  /*
   * The 48 gestures the editor had as a closed table, now registered, family by
   * family, in the order the palette lists them, then the nine rows of the menus
   * and the five toggles of the view's bars that became commands, and the Project
   * panel's New Folder. The registry refuses an id taken twice — `delete` and
   * `deleteAsset` are one keystroke apart — so a family that lost a command, or
   * two that claimed one, shows here.
   */
  it('registers the kernel\'s commands first, family by family, each once', () => {
    expect(registries.commands.values().map((command) => command.id)).toEqual([
      // edit
      'undo', 'redo', 'save', 'openCommandPalette', 'duplicate', 'delete', 'toggleVisibility', 'group', 'rename',
      'addEmpty',
      // scene file
      'newScene', 'saveSceneAs', 'revertScene', 'duplicateScene', 'renameScene', 'openScene', 'openSceneInNewWindow',
      'setStartScene', 'sceneSettings', 'revealScene', 'deleteScene',
      // asset
      'revealAsset', 'deleteAsset', 'newFolder',
      // prefab
      'createPrefab', 'createPrefabVariant', 'selectPrefabInstances', 'applyPrefabOverrides', 'revertPrefabOverrides',
      'unpackPrefab', 'revertEntityOverride', 'revealPrefab', 'selectInstanceOwner',
      // model, export
      'unpackModel', 'runExport',
      // play
      'play', 'playFullScreen', 'stop', 'togglePause', 'stepFrame', 'keepTuning',
      // device
      'launchOnDevices', 'stopDeviceServer', 'deviceServerPort', 'reclaimDevicePort', 'copyDeviceLink', 'openDevicePage',
      'newDeviceLink', 'toggleLiveReload', 'toggleDeviceStats', 'captureDevices', 'toggleForceWebGL',
      // project, view: rows of the menus until they became commands
      'openProject', 'closeProject', 'packageProject', 'projectSettings', 'studioSettings', 'resetLayout', 'saveLayout',
      'toggleSnap', 'toggleGizmos', 'toggleGrid', 'toggleAnimated', 'toggleStats',
    ]);
  });

  it('registers into registries of its own, and takes it all out again when disposed', () => {
    const own = createEditorRegistries();
    const activation = activateEditor(own);

    expect(own.commands.values()).toHaveLength(64);
    expect(own.menuBar.values()).toHaveLength(5);
    expect(own.toolbar.values()).toHaveLength(21);
    expect(own.panels.values()).toHaveLength(5);
    expect(own.tools.values()).toHaveLength(4);
    expect(own.worldOverlays.values()).toEqual([]);
    expect(own.drawings.values().map(({ id }) => id)).toEqual(['defaultLights']);
    expect(own.panes.values()).toHaveLength(4);
    expect(own.windowServices.values()).toEqual([]);
    expect(() => activateEditor(own)).toThrow('The command "undo" is already registered.');

    activation.dispose();
    expect(Object.entries(own).filter(([, registry]) => registry.values().length > 0).map(([name]) => name)).toEqual([]);
  });
});

describe('the Add menu', () => {
  const menuOf = (groups: Parameters<typeof registries.addMenu.register>[0][]) => {
    const own = createEditorRegistries();
    for (const group of groups) own.addMenu.register(group);
    return addMenuGroups(own.addMenu).map(({ label, entries }) => [label, entries.map((entry) => (entry === null ? null : entry.label))]);
  };
  const beacon = { label: 'Beacon', create: () => samples.beaconEntity() };
  const eye = { label: 'Eye', create: () => samples.eyeEntity() };
  const box = { label: 'Box', create: () => samples.boxEntity() };

  it('lists the submenus in the order they declare, each with its entries as they were given', () => {
    expect(
      menuOf([
        { id: 'sample.eye', label: 'Seeing', order: 20, entries: [eye] },
        { id: 'sample.box', label: 'Drawing', order: 10, entries: [box, null, beacon] },
      ]),
    ).toEqual([
      ['Drawing', ['Box', null, 'Beacon']],
      ['Seeing', ['Eye']],
    ]);
  });

  it('merges the types that name one submenu, in the order they registered', () => {
    expect(
      menuOf([
        { id: 'sample.beacon', label: 'Signals', order: 10, entries: [beacon] },
        { id: 'sample.eye', label: 'Signals', order: 10, entries: [eye] },
      ]),
    ).toEqual([['Signals', ['Beacon', 'Eye']]]);
  });
});

describe('the viewport\'s markers and helpers', () => {
  const rules = markerRules(registries.overlays);
  const MARK = { color: 0xffaa00, pixels: 11, order: 2 };

  it('rank the marked types by the order each declares', () => {
    expect(rules.markedTypes.filter((type) => type.startsWith('sample.'))).toEqual(['sample.eye', 'sample.beacon']);
  });

  it('mark nothing on what draws geometry of its own', () => {
    const box = samples.boxEntity();
    const beacon = samples.beaconEntity();
    const both = samples.boxEntity();
    both.components.push(samples.beaconType.create());
    const scene = sceneWith([box, beacon, both, createEntity('Empty')]);

    expect(rules.markerStyleFor(scene, box.entity.id)).toBeUndefined();
    expect(rules.markerStyleFor(scene, both.entity.id)).toBeUndefined();
    expect(rules.markerStyleFor(scene, beacon.entity.id)).toEqual(MARK);
    expect(rules.drawsNothing(scene, beacon.entity.id)).toBe(true);
  });
});

describe('the Hierarchy\'s icons', () => {
  it('rank the types that decide a row, an instance before any, each with its icon', () => {
    const ranked = [...registries.icons.values()].sort((a, b) => a.order - b.order);

    expect(ranked[0]).toMatchObject({ id: 'prefabInstance', icon: Boxes });
    expect(ranked.filter(({ id }) => id.startsWith('sample.')).map(({ id, icon }) => [id, icon])).toEqual([
      ['sample.beacon', RadioTower],
      ['sample.eye', Eye],
    ]);
  });
});

describe('the pane of a type written as a schema', () => {
  const schema = {
    mode: { type: 'enum', label: 'Mode', default: 'steady', options: [{ value: 'steady', label: 'Steady' }, { value: 'blinking', label: 'Blinking' }] },
    reach: { type: 'number', label: 'Reach', default: 1, min: 0, step: 0.5, shownWhen: { field: 'mode', equals: 'blinking' } },
    aim: { type: 'vec3', label: 'Aim', default: [0, 1, 0], separatorBefore: true },
    image: { type: 'asset', label: 'Image', kind: 'texture' },
    tint: { type: 'color', label: 'Tint', default: '#ffffff' },
    on: { type: 'boolean', label: 'On', default: true },
  } as const satisfies Schema;

  const beacon = (mode: samples.BeaconComponent['mode']): ComponentDoc => ({ ...samples.beaconType.create(), mode });

  it('is a row per field in their order, a rule where a field asks for one, and only the bounds a field gives', () => {
    const pane = derivedPane('sample.beacon', schema, undefined, beacon('steady'), services);

    // Through JSON, which drops the functions: the conditions are checked below.
    expect(pane.key).toBe('sample.beacon');
    expect(JSON.parse(JSON.stringify(pane.entries))).toEqual([
      { path: ['mode'], label: 'Mode', type: 'enum', options: [{ value: 'steady', label: 'Steady' }, { value: 'blinking', label: 'Blinking' }] },
      { path: ['reach'], label: 'Reach', type: 'number', min: 0, step: 0.5 },
      { kind: 'separator' },
      { path: ['aim'], label: 'Aim', type: 'vec3' },
      { params: { view: 'asset', assetKind: 'texture' }, path: ['image'], label: 'Image' },
      { path: ['tint'], label: 'Tint' },
      { path: ['on'], label: 'On' },
    ]);
  });

  it('shows a conditional row only while the field it names holds the value', () => {
    const [, reach] = derivedPane('sample.beacon', schema, undefined, beacon('steady'), services).entries;
    // Asked of a beacon, which holds a `mode`: the pane reads any component by the key the condition names.
    const shown = (component: ComponentDoc): boolean | undefined =>
      reach !== undefined && 'path' in reach ? reach.visibleWhen?.(component) : undefined;

    expect(shown(beacon('blinking'))).toBe(true);
    expect(shown(beacon('steady'))).toBe(false);
  });

  it('is none for a type nobody registered', () => {
    expect(paneEntriesFor(createEditorRegistries(), services, beacon('steady')).entries).toEqual([]);
  });
});

describe('a component of a type this editor does not define', () => {
  it('is named on the entity that carries it, and on no other', () => {
    const box = samples.boxEntity();
    const other = samples.boxEntity();
    const file = JSON.parse(serializeScene(registries, sceneWith([box, other])));
    file.components['plugin.flicker'] = { [box.entity.id]: { f1: { id: 'f1', type: 'plugin.flicker', rate: 3 } } };
    file.components['acme.trail'] = { [box.entity.id]: { t1: { id: 't1', type: 'acme.trail' } } };
    file.componentVersions = { ...file.componentVersions, 'plugin.flicker': 1, 'acme.trail': 1 };
    const scene = unwrap(decodeScene(registries, stableJson(file)), 'Scene file');

    expect(unknownTypesOn(scene, box.entity.id)).toEqual(['acme.trail', 'plugin.flicker']);
    expect(unknownTypesOn(scene, other.entity.id)).toEqual([]);
  });

  it('is a folder of the Inspector, so the pane is rebuilt when the entity gains or loses one', () => {
    const box = samples.boxEntity();
    const file = JSON.parse(serializeScene(registries, sceneWith([box])));
    const plain = unwrap(decodeScene(registries, stableJson(file)), 'Scene file');
    file.components['plugin.flicker'] = { [box.entity.id]: { f1: { id: 'f1', type: 'plugin.flicker' } } };
    file.componentVersions['plugin.flicker'] = 1;
    const carrying = unwrap(decodeScene(registries, stableJson(file)), 'Scene file');

    services.documents.load(plain);
    const without = inspectorSignature(registries, services, box.entity.id);
    services.documents.load(carrying);
    const withOne = inspectorSignature(registries, services, box.entity.id);

    expect(withOne).toBe(`${without},?plugin.flicker`);
  });
});
