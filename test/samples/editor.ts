import { combineDisposables, createEntity, type Disposable } from '@three-studio/core';
import {
  annotation,
  placeTemplate,
  type AddMenuGroup,
  type AssetKindView,
  type ComponentHelper,
  type EditorRegistries,
  type EntityOverlay,
  type HierarchyIcon,
} from '@three-studio/editor';
import { Eye, Radio, RadioTower } from 'lucide-react';
import { BoxHelper, Camera, CameraHelper } from 'three/webgpu';
import { beaconEntity, beaconType, boxEntity, boxType, eyeEntity, eyeType, signalKind } from './core';

/*
 * The samples as the editor shows them. A box is clicked by what it draws. A
 * beacon and an eye are marked instead, the eye first where an entity holds
 * both, and each has a helper while it is selected: the frustum of an eye, and
 * the outline of what a beacon draws. A signal is placed as a beacon that names
 * it, at half its strength.
 */

const eyeFrustum: ComponentHelper<'sample.eye'> = {
  type: eyeType.id,
  mount: (_, source) => (source instanceof Camera ? annotation(new CameraHelper(source)) : null),
};

const beaconOutline: ComponentHelper<'sample.beacon'> = {
  type: beaconType.id,
  mount: (_, source) => annotation(new BoxHelper(source)),
};

const OVERLAYS: readonly EntityOverlay[] = [
  { id: boxType.id, drawsGeometry: true, marker: null, helper: null },
  { id: beaconType.id, drawsGeometry: false, marker: { color: 0xffaa00, pixels: 11, order: 2 }, helper: () => beaconOutline },
  { id: eyeType.id, drawsGeometry: false, marker: { color: 0x00aaff, pixels: 11, order: 1 }, helper: () => eyeFrustum },
];

const ICONS: readonly HierarchyIcon[] = [
  { id: beaconType.id, icon: RadioTower, order: 20 },
  { id: eyeType.id, icon: Eye, order: 30 },
];

const addMenu: AddMenuGroup = {
  id: boxType.id,
  label: 'Sample',
  order: 90,
  entries: [
    { label: 'Box', create: () => boxEntity() },
    null,
    { label: 'Beacon', create: () => beaconEntity() },
    { label: 'Eye', create: () => eyeEntity() },
  ],
};

const signalView: AssetKindView = {
  id: signalKind.id,
  icon: Radio,
  place: (asset, at, ctx) =>
    void placeTemplate(ctx, asset, createEntity(asset.name, [{ ...beaconType.create(), signalId: asset.id, strength: 0.5 }]), at),
};

export function activate(registries: EditorRegistries): Disposable {
  return combineDisposables([
    ...OVERLAYS.map((overlay) => registries.overlays.register(overlay)),
    ...ICONS.map((icon) => registries.icons.register(icon)),
    registries.addMenu.register(addMenu),
    registries.assetKindViews.register(signalView),
  ]);
}
