import { isTslMaterial, materialKind, modelFormat, modelKind, type Decoded } from '@three-studio/core';
import { describe, expect, it } from 'vitest';

/* What a model's settings hold per format, and what a material's file and document are. */

function faults<T>(decoded: Decoded<T>): string[] {
  return decoded.ok ? [] : decoded.diagnostics.map((fault) => `${fault.path.join('.')}: ${fault.message}`);
}

describe('a model’s settings', () => {
  it('read its format as a union under `format`', () => {
    const fbx = { ...modelKind.create(), format: modelFormat('fbx') };
    expect(modelKind.decode(fbx, [])).toEqual({ ok: true, value: fbx });
    expect(faults(modelKind.decode({ ...fbx, format: { kind: 'fbx', importCameras: true } }, []))).toEqual([
      'format.collisionMeshes: is missing',
      'format.importCameras: is no field this build reads',
    ]);
  });
});

describe('a material', () => {
  it('is a document of its own, whose values a component’s object may be filled by', () => {
    expect(materialKind.library?.suffix).toBe('.material.json');
    expect(materialKind.library?.values).toBeDefined();
  });

  it('is code in the module forms alone', () => {
    expect(isTslMaterial('a.material.ts')).toBe(true);
    expect(isTslMaterial('a.material.js')).toBe(true);
    expect(isTslMaterial('a.material.json')).toBe(false);
  });
});
