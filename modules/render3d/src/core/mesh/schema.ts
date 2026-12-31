import type { Component, Infer, Schema } from '@three-studio/core';
import { geometryField } from '../geometry';
import { materialFields } from '../material';

/** A primitive three draws, as its fields. The order is the pane's. */
export const meshSchema = {
  castShadow: { type: 'boolean', label: 'Cast shadows', default: true },
  receiveShadow: { type: 'boolean', label: 'Receive shadows', default: true },
  // Shape first: it is what the object is, and a displacement map is useless
  // without the segment counts that live here.
  geometry: { ...geometryField, separatorBefore: true },
  /*
   * A material asset it draws with, shared with every mesh linking it; none,
   * and it draws with its own, below. Linked, the rows below show and edit the
   * asset's values.
   */
  materialId: { type: 'asset', label: 'Material', kind: 'material', emptyLabel: 'Embedded', separatorBefore: true },
  material: { type: 'object', label: 'Material', linkedBy: 'materialId', fields: materialFields },
} as const satisfies Schema;

export type MeshComponent = Component<'mesh', Infer<typeof meshSchema>>;
