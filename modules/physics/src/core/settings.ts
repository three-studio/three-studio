import { defineSetting, fixedId } from '@three-studio/core';
import { collisionLayerField, createDefaultLayer, layerNamesProblem, layerTableProblem } from './layers';

/** The page of Project Settings physics' settings are shown on. */
export const PHYSICS_CATEGORY = fixedId('settingsCategory', 'physics');

export const physicsGravity = defineSetting({
  id: fixedId('setting', 'physics.gravity'),
  scope: 'project',
  category: PHYSICS_CATEGORY,
  section: 'Simulation',
  hint: 'Metres per second squared.',
  field: { type: 'vec3', label: 'Gravity', default: [0, -9.81, 0] },
});

/**
 * Collision layers, in the order the matrix shows them: Default first, sixteen
 * at most. A collider names one by id, and two colliders meet when their
 * layers touch (`layersTouch`).
 */
export const physicsLayers = defineSetting({
  id: fixedId('setting', 'physics.layers'),
  scope: 'project',
  category: PHYSICS_CATEGORY,
  section: 'Collision',
  hint: 'Every Collider starts on Default. Removing a layer puts its Colliders on Default.',
  field: { type: 'list', label: 'Layers', item: collisionLayerField, default: [createDefaultLayer()] },
  problem: (layers) => layerTableProblem(layers) ?? layerNamesProblem(layers),
});
