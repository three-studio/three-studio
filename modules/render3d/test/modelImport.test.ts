import { fixedId, textureKind, type StagedFile } from '@three-studio/core';
import { modelFormat, modelKind, type ModelSettings } from '@three-studio/render3d/core';
import { describe, expect, it } from 'vitest';
import {
  applySettingsToKin,
  buildImportPlan,
  createRows,
  updateRowSettings,
} from '../../../packages/editor/src/import/plan';
import { deriveRows } from '../../../packages/editor/src/inspector/derivePane';
import { isSeparator } from '../../../packages/editor/src/inspector/fields';
import { modelFacts } from '../src/editor/importPreview';
import { windowRegistries } from './windowRegistries';

/*
 * A model in the Import dialog: the rows its settings give, each format's own
 * among them, what they write into the plan, and what its preview read of it.
 */

const fbx = (over: Partial<Omit<ModelSettings, 'kind'>> = {}): ModelSettings => ({ ...modelKind.create(), format: modelFormat('fbx'), ...over });

const FORMATS = {
  fbx: { importerId: fixedId('importer', 'model.fbx'), formatLabel: 'FBX', settings: fbx() },
  gltf: { importerId: fixedId('importer', 'model.gltf'), formatLabel: 'glTF', settings: modelKind.create() },
};

const staged = (id: string, format: keyof typeof FORMATS): StagedFile => ({
  id,
  fileName: `${id}.${format}`,
  sourcePath: `/tmp/${id}.${format}`,
  sizeBytes: 10,
  kind: 'model',
  ...FORMATS[format],
  conflict: null,
  companions: [],
});

describe('the rows of a model\'s settings', () => {
  const pathsOf = (rows: ReturnType<typeof deriveRows>) => rows.entries.map((row) => (isSeparator(row) ? '---' : row.path.join('.')));

  it('are its trunk, then under a rule its format\'s own, with no selector', () => {
    const rows = deriveRows(modelKind.settings, fbx());
    expect(pathsOf(rows)).toEqual([
      'scale',
      'upAxis',
      'importMaterials',
      'importAnimations',
      'generateColliders',
      'maxTextureSize',
      'compressGeometry',
      '---',
      'format.collisionMeshes',
    ]);

    const other = deriveRows(modelKind.settings, modelKind.create());
    expect(other.key).not.toBe(rows.key);
    expect(pathsOf(other).slice(-2)).toEqual(['format.importCameras', 'format.importLights']);
  });

  it('are the same list until the value holds another format', () => {
    const settings = modelKind.create();
    expect(deriveRows(modelKind.settings, { ...settings, scale: 2 })).toBe(deriveRows(modelKind.settings, settings));
  });

  it('write a format\'s own field inside `format`, decoded by the kind into the plan', () => {
    const rows = createRows([staged('a', 'fbx')]);
    const decoded = modelKind.decode({ ...rows[0]?.settings, format: { ...modelFormat('fbx'), collisionMeshes: 'keep' } }, []);
    if (!decoded.ok) throw new Error('the written settings did not decode');

    const plan = buildImportPlan(updateRowSettings(rows, 'a', decoded.value), '');
    expect(plan[0]?.settings).toMatchObject({ format: { kind: 'fbx', collisionMeshes: 'keep' } });
  });

  it('apply to every model of the same format, and to no other: a GLB has none of an FBX\'s fields', () => {
    const rows = updateRowSettings(createRows([staged('a', 'fbx'), staged('b', 'fbx'), staged('c', 'gltf')]), 'a', fbx({ scale: 0.01 }));

    const applied = applySettingsToKin(windowRegistries().assetKinds, rows, 'a');
    expect(applied.map((row) => row.settings)).toMatchObject([
      { scale: 0.01, format: { kind: 'fbx' } },
      { scale: 0.01, format: { kind: 'fbx' } },
      { scale: 1, format: { kind: 'gltf' } },
    ]);
  });
});

describe('what the preview read of a model', () => {
  const tree = modelFacts({ meshes: 2, triangles: 4800, materials: 1, animations: 0, size: [2746, 1000, 500] });

  it('says its counts, then its bounds at the draft’s scale', () => {
    expect(tree.describe(fbx({ scale: 0.01 }))).toEqual([
      '2 meshes · 4.8k tris · 1 material',
      'bounds 2746 × 1000 × 500 → 27.5 m at ×0.01',
    ]);
  });

  it('offers Fit to 1 m, from its bounds whatever its scale', () => {
    const [fit] = tree.actions ?? [];
    expect(fit?.label).toBe('Fit to 1 m');
    expect(fit?.apply(fbx({ scale: 3 }))).toMatchObject({ scale: 1 / 2746 });
    // Another kind's settings are left as they are.
    const png = { ...textureKind.create() };
    expect(fit?.apply(png)).toBe(png);
  });
});
