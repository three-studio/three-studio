import {
  assertDefined,
  assetKindForFile,
  assetKindInfo,
  defaultSettings,
  importerForFile,
  type TextReader,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { builtInRegistries } from '../../registries';

/*
 * The files a scene draws from: a model of each format, a material in data or
 * in code, a shader. What each importer claims, what it starts its settings at,
 * and what a model brings with it.
 */

const registries = builtInRegistries();

/** A filesystem that is a map, which is the whole point of injecting the reader. */
const reading = (files: Record<string, string>): TextReader => {
  return async (path) => files[path] ?? null;
};

/** The importer of a file, which has one. */
const importerOf = (fileName: string) => assertDefined(importerForFile(registries, fileName), `the importer of ${fileName}`);

describe('the importer of a file', () => {
  it('is one per format of a model, not one for the kind', () => {
    expect(importerForFile(registries, 'tree.fbx')?.id).toBe('model.fbx');
    expect(importerForFile(registries, 'tree.glb')?.id).toBe('model.gltf');
    expect(importerForFile(registries, 'tree.gltf')?.id).toBe('model.gltf');
    expect(importerForFile(registries, 'tree.obj')?.id).toBe('model.obj');
  });

  it('keeps a bare .json landing on material, as every stored sidecar assumes', () => {
    // Reclassifying one would orphan its sidecar on the next scan, and the
    // scan deletes orphan sidecars: the id, and every scene reference to it,
    // would go with it.
    expect(assetKindForFile(registries, 'legacy.json')).toBe('material');
  });

  it('gives a model its folder and the extensions of each format', () => {
    const model = assertDefined(assetKindInfo(registries).get('model'), 'the model kind');
    expect(model.directory).toBe('models');
    expect(model.extensions).toEqual(expect.arrayContaining(['glb', 'gltf', 'fbx', 'obj']));
  });

  it('classifies by extension', () => {
    expect(assetKindForFile(registries, 'tree.glb')).toBe('model');
    expect(assetKindForFile(registries, 'scene.gltf')).toBe('model');
    expect(assetKindForFile(registries, 'water.wgsl')).toBe('shader');
  });

  it('prefers the compound suffix over the plain extension', () => {
    // A TSL material is a TypeScript module, whose extension says no more.
    expect(assetKindForFile(registries, 'holo.material.ts')).toBe('material');
    expect(assetKindForFile(registries, 'holo.material.json')).toBe('material');
  });
});

describe('per-format defaults', () => {
  it('gives each model format the shared trunk, and its own format by the extension', () => {
    expect(defaultSettings(registries, 'model', 'tree.fbx')).toEqual({
      kind: 'model',
      scale: 1,
      upAxis: 'y',
      importMaterials: true,
      importAnimations: true,
      generateColliders: false,
      maxTextureSize: 2048,
      compressGeometry: true,
      format: { kind: 'fbx', collisionMeshes: 'ignore' },
    });
    expect(defaultSettings(registries, 'model', 'tree.obj')).toMatchObject({ format: { kind: 'obj', computeNormals: true } });
    expect(defaultSettings(registries, 'model', 'tree.gltf')).toMatchObject({
      format: { kind: 'gltf', importCameras: false, importLights: false },
    });
  });

  it('labels a format by its importer, else by its kind', () => {
    expect(importerForFile(registries, 'tree.fbx')?.label).toBe('FBX');
    expect(importerForFile(registries, 'Stone.material.json')?.label).toBe('Material');
  });

  it('falls back to the first importer of the kind when there is no file name', () => {
    expect(defaultSettings(registries, 'model')).toMatchObject({ kind: 'model', format: { kind: 'gltf' } });
  });

  it('tags TSL materials as authored code, presets as data', () => {
    expect(defaultSettings(registries, 'material', 'holo.material.ts')).toEqual({
      kind: 'material',
      authoring: 'tsl',
    });
    expect(defaultSettings(registries, 'material', 'stone.material.json')).toEqual({
      kind: 'material',
      authoring: 'preset',
    });
  });

  it('defaults shaders to the render stage', () => {
    expect(defaultSettings(registries, 'shader')).toEqual({ kind: 'shader', stage: 'render' });
  });
});

describe('companion files', () => {
  it("reads a glTF's own buffers and images rather than guessing them", async () => {
    const gltf = importerOf('tree.gltf');
    const read = reading({
      'tree.gltf': JSON.stringify({
        buffers: [{ uri: 'tree.bin' }, { uri: 'data:application/octet-stream;base64,AA==' }],
        images: [{ uri: 'textures/bark%20a.png' }, { uri: 'https://example.com/leaf.png' }],
      }),
    });

    const found = await gltf.companions('tree.gltf', read);
    // Decoded, so the copy uses the name the filesystem actually has.
    expect([...found].sort()).toEqual(['textures/bark a.png', 'tree.bin']);
  });

  it('brings nothing along for the formats that pack everything in', async () => {
    const read = reading({});
    expect(await importerOf('tree.glb').companions('tree.glb', read)).toEqual([]);
    expect(await importerOf('tree.fbx').companions('tree.fbx', read)).toEqual([]);
  });

  it('follows an OBJ into its material library and out to the maps', async () => {
    const obj = importerOf('tree.obj');
    const read = reading({
      'tree.obj': 'mtllib mats/tree.mtl\nv 0 0 0\n',
      // Relative to the library, not to the model that names it.
      'mats/tree.mtl': 'newmtl bark\nmap_Kd -s 1 1 1 bark.png\nbump normal.png\n',
    });

    expect([...(await obj.companions('tree.obj', read))].sort()).toEqual([
      'mats/bark.png',
      'mats/normal.png',
      'mats/tree.mtl',
    ]);
  });

  it('imports an OBJ whose library was named but never shipped', async () => {
    const obj = importerOf('tree.obj');
    const read = reading({ 'tree.obj': 'mtllib missing.mtl\n' });
    expect(await obj.companions('tree.obj', read)).toEqual(['missing.mtl']);
  });

  it('refuses a reference that would reach outside the folder it came from', async () => {
    const gltf = importerOf('tree.gltf');
    const read = reading({
      'tree.gltf': JSON.stringify({
        buffers: [{ uri: '../../../etc/passwd' }, { uri: '/absolute.bin' }, { uri: '  ' }],
      }),
    });
    expect(await gltf.companions('tree.gltf', read)).toEqual([]);
  });

  it('refuses a reference that only reaches outside once it is decoded', async () => {
    // `%2e%2e` is two dots as a URI spells them. The check used to read the
    // text as written and decode it afterwards, so this passed as an ordinary
    // name and came out of the set as `../` — and every caller joins what comes
    // out onto a folder.
    const gltf = importerOf('tree.gltf');
    const read = reading({
      'tree.gltf': JSON.stringify({
        buffers: [
          { uri: '%2e%2e/%2e%2e/.ssh/id_rsa' },
          { uri: 'textures/..%2f..%2fsecret.png' },
          { uri: '%5c..%5csecret.bin' },
          { uri: '%2fabsolute.bin' },
          { uri: 'C:\\textures\\bark.png' },
          { uri: 'C%3A%5Ctextures%5Cbark.png' },
          { uri: 'blob:https://example.com/1234' },
          { uri: 'tree%00.bin' },
        ],
      }),
    });
    expect(await gltf.companions('tree.gltf', read)).toEqual([]);
  });

  it('skips a reference that does not decode, and keeps the ones after it', async () => {
    const gltf = importerOf('tree.gltf');
    const read = reading({
      'tree.gltf': JSON.stringify({ images: [{ uri: '100%.png' }, { uri: 'bark.png' }] }),
    });
    expect(await gltf.companions('tree.gltf', read)).toEqual(['bark.png']);

    // An OBJ used to throw outright, which failed whatever had asked: an import,
    // a move, an export.
    const obj = importerOf('tree.obj');
    expect(await obj.companions('tree.obj', reading({ 'tree.obj': 'mtllib 100%.mtl\n' }))).toEqual(
      [],
    );
  });

  it('reads the paths exporters actually write', async () => {
    const gltf = importerOf('tree.gltf');
    const read = reading({
      'tree.gltf': JSON.stringify({
        // A sibling named the explicit way, a doubled slash, and two dots inside
        // a name, which is a name and not a step up.
        buffers: [{ uri: './tree.bin' }, { uri: 'maps//bark.png' }, { uri: 'leaf..final.png' }],
      }),
    });
    expect([...(await gltf.companions('tree.gltf', read))].sort()).toEqual([
      'leaf..final.png',
      'maps/bark.png',
      'tree.bin',
    ]);

    // Windows separators, in the library name and in the maps it lists.
    const obj = importerOf('tree.obj');
    const objRead = reading({
      'tree.obj': 'mtllib mats\\tree.mtl\n',
      'mats/tree.mtl': 'newmtl bark\nmap_Kd textures\\bark.png\n',
    });
    expect([...(await obj.companions('tree.obj', objRead))].sort()).toEqual([
      'mats/textures/bark.png',
      'mats/tree.mtl',
    ]);
  });

  it('imports a malformed glTF rather than refusing it', async () => {
    // The loader produces an error the author can act on; refusing the import
    // only hides which file is broken.
    const gltf = importerOf('tree.gltf');
    expect(await gltf.companions('tree.gltf', reading({ 'tree.gltf': 'not json' }))).toEqual([]);
  });
});
