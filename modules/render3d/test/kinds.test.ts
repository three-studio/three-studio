import {
  decodeAssetSettings,
  defaultSettings,
  fixedId,
  readDocument,
  stableJson,
  writeDocument,
  type Decoded,
} from '@three-studio/core';
import {
  MATERIAL_ASSET_VERSION,
  createMaterial,
  materialKind,
  modelFormat,
  modelKind,
  shaderKind,
} from '@three-studio/render3d/core';
import { describe, expect, it } from 'vitest';
import { gameRegistries } from './registries';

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
      'format.importCameras: is no field this version reads',
    ]);
  });

  it('are read back as each format’s importer made them, and refused in one line in a format nothing reads', () => {
    const registries = gameRegistries();
    const made = registries.importers
      .values()
      .flatMap((importer) => (importer.kind === 'model' ? [defaultSettings(registries, 'model', `crate.${importer.extensions[0] ?? ''}`)] : []));
    const formats = made.map((settings) => (settings.kind === 'model' ? settings.format.kind : undefined));
    expect(new Set(formats)).toEqual(new Set(['fbx', 'gltf', 'obj']));

    for (const settings of made) {
      expect(decodeAssetSettings(registries, JSON.parse(JSON.stringify(settings)))).toEqual({ ok: true, value: settings });
    }
    expect(faults(decodeAssetSettings(registries, { ...modelKind.create(), format: { kind: 'blend' } }))).toEqual([
      'format.kind: expected one of "gltf", "fbx", "obj", found "blend"',
    ]);
  });

  it('are a new object each time, their format’s included', () => {
    expect(modelKind.create().format).not.toBe(modelKind.create().format);
  });
});

describe('the kinds that draw whose assets are documents', () => {
  it('are the material alone', () => {
    const documents = [modelKind, materialKind, shaderKind].flatMap(({ id, library }) => (library === undefined ? [] : [id]));
    expect(documents).toEqual(['material']);
  });
});

describe('a material', () => {
  it('is a document of its own, whose values a component’s object may be filled by', () => {
    expect(materialKind.library?.suffix).toBe('.material.json');
    expect(materialKind.library?.values).toBeDefined();
  });

  it('is filed as its version and its values, sorted for a diff, and reads back as itself', () => {
    const registries = gameRegistries();
    const material = createMaterial('#c08040');
    const text = writeDocument(registries, materialKind, material);
    expect(text).toBe(stableJson({ version: MATERIAL_ASSET_VERSION, material }));
    expect(readDocument(registries, materialKind, text, fixedId('asset', 'stone'))).toEqual({ ok: true, value: material });
  });

  it('is refused at version 1, whose image slots were not named for their ids, and for such a name under its own', () => {
    const registries = gameRegistries();
    const { colorMapId, ...older } = createMaterial();
    const read = (file: unknown) => faults(readDocument(registries, materialKind, JSON.stringify(file), fixedId('asset', 'stone')));

    expect(read({ version: 1, material: { ...older, colorMap: colorMapId } })).toEqual([
      'version: written in format 1; this version reads format 2 and does not convert it',
    ]);
    expect(read({ version: MATERIAL_ASSET_VERSION, material: { ...older, colorMap: colorMapId } })).toEqual([
      'material.colorMapId: is missing',
      'material.colorMap: is no field this version reads',
    ]);
  });

  it('is code in the module forms alone', () => {
    const registries = gameRegistries();
    const authoring = (fileName: string) => {
      const settings = defaultSettings(registries, 'material', fileName);
      return settings.kind === 'material' ? settings.authoring : undefined;
    };
    expect(['a.material.ts', 'A.MATERIAL.JS', 'a.material.json', 'a.json'].map(authoring)).toEqual(['tsl', 'tsl', 'preset', 'preset']);
  });
});
