import { createMeshEntity, type GeometryKind } from '@three-studio/core';
import type { Feature } from '../feature';
import { onGrid } from '../moduleBench';

const SHAPES: readonly GeometryKind[] = ['box', 'sphere', 'cylinder', 'torus', 'capsule', 'torusKnot'];

/** Still meshes under a shadowed sun, of a few shapes, as a level is mostly made of. */
export const render3d: Feature = {
  id: 'render3d',
  registers: ['mesh', 'model', 'light', 'camera', 'batching'],
  sources: [
    'node_modules/three/examples/jsm/controls/OrbitControls.js',
    'node_modules/three/examples/jsm/helpers/RectAreaLightHelper.js',
    'node_modules/three/examples/jsm/libs',
    'node_modules/three/examples/jsm/lights',
    'node_modules/three/examples/jsm/loaders',
    'packages/core/src/assets/import/importers/FbxImporter.ts',
    'packages/core/src/assets/import/importers/GltfImporter.ts',
    'packages/core/src/assets/import/importers/ModelImporter.ts',
    'packages/core/src/assets/import/importers/ObjImporter.ts',
    'packages/core/src/assets/import/importers/TextureImporter.ts',
    'packages/core/src/assets/kinds/model.ts',
    'packages/core/src/assets/kinds/texture.ts',
    'packages/core/src/components/camera',
    'packages/core/src/components/light',
    'packages/core/src/components/mesh',
    'packages/core/src/components/model',
    'packages/core/src/scene/geometry.ts',
    'packages/core/src/scene/material.ts',
    'packages/core/src/scene/modelUnpack.ts',
    'packages/editor/src/commands/modelCommands.ts',
    'packages/editor/src/components/camera',
    'packages/editor/src/components/light',
    'packages/editor/src/components/mesh',
    'packages/editor/src/components/model',
    'packages/editor/src/import/preview/ImagePreview.ts',
    'packages/editor/src/import/preview/ModelPreview.ts',
    'packages/runtime/src/MeshBatcher.ts',
    'packages/runtime/src/assets/importSettings.ts',
    'packages/runtime/src/assets/loadModel.ts',
    'packages/runtime/src/assets/modelNodes.ts',
    'packages/runtime/src/batchingSubsystem.ts',
    'packages/runtime/src/components/camera',
    'packages/runtime/src/components/light',
    'packages/runtime/src/components/mesh',
    'packages/runtime/src/components/model',
    'packages/runtime/src/systems/geometry.ts',
    'packages/runtime/src/systems/material.ts',
  ],
  needs: [],
  bench: {
    unit: (index) => onGrid(createMeshEntity(SHAPES[index % SHAPES.length] ?? 'box'), index, 1.5, 0.5),
    count: { node: 300, app: 3000 },
    settleFrames: 1,
    bytesPerFrame: 64,
  },
};
