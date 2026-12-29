import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { beforeAll, describe, expect, it } from 'vitest';
import { assertDefined, checks, isRecord } from '@three-studio/core';
import { readGlb, writeGlb } from '../../../src/copies/glb/container';
import type { GlbContents, GltfAccessor, GltfJson, GltfView } from '../../../src/copies/glb/document';
import { rewriteGlb, type RewriteOptions } from '../../../src/copies/glb/rewrite';
import type { EncodeMode, GeometryEncoder } from '../../../src/copies/glb/views';

/*
 * The GLB container, taken apart and put back together.
 *
 * The images in a `.glb` have no sidecar, no id and no row in the project, so
 * the only way to cap their size is to write the file out again with different
 * bytes in their views. Everything else in the file has to survive that
 * untouched — and "untouched" here means the accessors still address the same
 * numbers, which is not something a viewer would tell you about: bad offsets
 * decode into geometry, just the wrong geometry.
 */

const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

/** A `.glb` built by hand, so the bytes under the test are known exactly. */
function glb(json: object, bin: Buffer): Buffer {
  const jsonBytes = Buffer.from(JSON.stringify(json), 'utf8');
  const pad = (n: number) => (n + 3) & ~3;
  const jsonPadded = Buffer.alloc(pad(jsonBytes.length), 0x20);
  jsonBytes.copy(jsonPadded);
  const binPadded = Buffer.alloc(pad(bin.length));
  bin.copy(binPadded);

  const total = 12 + 8 + jsonPadded.length + 8 + binPadded.length;
  const out = Buffer.alloc(total);
  out.writeUInt32LE(0x46546c67, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(total, 8);
  out.writeUInt32LE(jsonPadded.length, 12);
  out.writeUInt32LE(JSON_CHUNK, 16);
  jsonPadded.copy(out, 20);
  out.writeUInt32LE(binPadded.length, 20 + jsonPadded.length);
  out.writeUInt32LE(BIN_CHUNK, 24 + jsonPadded.length);
  binPadded.copy(out, 28 + jsonPadded.length);
  return out;
}

/** The view `at` of a file that has it. */
function viewAt(contents: GlbContents | null, at: number): GltfView {
  return assertDefined(contents?.json.bufferViews?.[at], `view ${at}`);
}

/** The accessor `at` of a file that has it. */
function accessorAt(contents: GlbContents | null, at: number): GltfAccessor {
  return assertDefined(contents?.json.accessors?.[at], `accessor ${at}`);
}

/** The bytes the view `at` addresses, found the way a loader would find them. */
function bytesOf(contents: GlbContents | null, at: number): Buffer {
  const view = viewAt(contents, at);
  const from = assertDefined(view.byteOffset, `the offset of view ${at}`);
  return assertDefined(contents, 'the file').bin.subarray(from, from + view.byteLength);
}

/** Asserts that what was read back is what was stored, to so many `digits`. */
function expectClose(read: readonly number[][], stored: readonly (readonly number[])[], digits: number): void {
  expect(read).toHaveLength(stored.length);
  for (const [index, vector] of read.entries()) {
    vector.forEach((value, component) =>
      expect(value).toBeCloseTo(assertDefined(stored[index]?.[component], `component ${component} of ${index}`), digits),
    );
  }
}

/** Geometry, then two images, in one blob. */
const MESH = Buffer.from('MESHDATA');
const FIRST = Buffer.from('IMAGE-ONE-BYTES!');
const SECOND = Buffer.from('IMAGE-TWO');

function sample(over: Partial<GltfJson> = {}): { json: GltfJson; bin: Buffer } {
  const bin = Buffer.concat([MESH, FIRST, SECOND]);
  const json: GltfJson = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: MESH.length },
      { buffer: 0, byteOffset: MESH.length, byteLength: FIRST.length },
      { buffer: 0, byteOffset: MESH.length + FIRST.length, byteLength: SECOND.length },
    ],
    accessors: [{ bufferView: 0, componentType: 5126, count: 2, type: 'VEC3' }],
    images: [
      { bufferView: 1, mimeType: 'image/jpeg' },
      { bufferView: 2, mimeType: 'image/png' },
    ],
    ...over,
  };
  return { json, bin };
}

/** Options with the lossy half off, which is what all of these want but one. */
const options = (
  scaleImage: (bytes: Buffer, mimeType: string) => Buffer | null = () => null,
): RewriteOptions => ({
  scaleImage: async (bytes, mimeType) => scaleImage(bytes, mimeType),
  quantizeNormals: false,
  quantizePositions: false,
  quantizeTexCoords: false,
  encodeGeometry: null,
});

/** Stands in for the scaler: shorter bytes, so every offset after it moves. */
const shrink = (_bytes: Buffer, mimeType: string): Buffer | null =>
  mimeType === 'image/jpeg' ? Buffer.from('SM') : null;

describe('reading and writing the container', () => {
  it('survives a round trip with its document and its blob intact', () => {
    const { json, bin } = sample();

    const read = readGlb(glb(json, bin));
    expect(read?.json).toEqual(json);
    expect(read?.bin.subarray(0, bin.length)).toEqual(bin);

    // And again from what this writes, which is the half that matters: the
    // file has to be readable by three, not only by this.
    const again = readGlb(writeGlb({ json, bin }));
    expect(again?.json).toEqual(json);
    expect(again?.bin.subarray(0, bin.length)).toEqual(bin);
  });

  it('pads every chunk to four bytes, which the format requires', () => {
    // An odd-length blob and a JSON string of no particular length.
    const written = writeGlb({ json: { buffers: [{ byteLength: 3 }] }, bin: Buffer.from('abc') });

    expect(written.length % 4).toBe(0);
    expect(written.readUInt32LE(8)).toBe(written.length);
    expect(written.readUInt32LE(12) % 4).toBe(0);
  });

  it('refuses what it cannot put back together', () => {
    expect(readGlb(Buffer.from('not a glb at all'))).toBeNull();
    // Version 1 is a different container entirely.
    const wrongVersion = glb(sample().json, sample().bin);
    wrongVersion.writeUInt32LE(1, 4);
    expect(readGlb(wrongVersion)).toBeNull();
  });

  it.each([
    ['a list that is none', { meshes: { 0: {} } }],
    ['a count written as text', { accessors: [{ bufferView: 0, componentType: 5126, count: '2', type: 'VEC3' }] }],
    ['an accessor of no type', { accessors: [{ bufferView: 0, componentType: 5126, count: 2 }] }],
    ['an offset before the blob', { bufferViews: [{ buffer: 0, byteOffset: -4, byteLength: 8 }] }],
    ['an attribute that names no accessor', { meshes: [{ primitives: [{ attributes: { POSITION: null } }] }] }],
    ['a node of half a mesh', { nodes: [{ mesh: 0.5 }] }],
    ['an image of a type that is no text', { images: [{ bufferView: 1, mimeType: 7 }] }],
    ['an extension that is no name', { extensionsUsed: [{ name: 'KHR_lights_punctual' }] }],
  ])('refuses as it opens a document holding %s', (_what, wrong) => {
    // Here, and not further on as an offset that is wrong but plausible: the
    // rebuild trusts every number it is given.
    const { json, bin } = sample();
    expect(readGlb(glb(json, bin))).not.toBeNull();
    expect(readGlb(glb({ ...json, ...wrong }, bin))).toBeNull();
  });
});

describe('replacing the images inside', () => {
  it('moves every view that follows a replaced one, and keeps the rest byte for byte', async () => {
    const rewritten = await rewriteGlb(sample(), options(shrink));

    // The geometry is the point: an accessor addresses it through view 0, so
    // those bytes have to still be those bytes.
    expect(bytesOf(rewritten, 0)).toEqual(MESH);
    expect(bytesOf(rewritten, 1)).toEqual(Buffer.from('SM'));
    // Untouched, but relocated: it sat after an image that got shorter.
    expect(bytesOf(rewritten, 2)).toEqual(SECOND);
  });

  it('keeps every view on a four-byte boundary, which accessors depend on', async () => {
    const rewritten = await rewriteGlb(sample(), options(shrink));

    for (const view of rewritten?.json.bufferViews ?? []) {
      expect(assertDefined(view.byteOffset, 'its offset') % 4).toBe(0);
    }
  });

  it('restates the buffer length, which no longer matches the source', async () => {
    const rewritten = await rewriteGlb(sample(), options(shrink));

    expect(rewritten?.json.buffers?.[0]?.byteLength).toBe(rewritten?.bin.length);
    expect(rewritten?.bin.length).toBeLessThan(sample().bin.length);
  });

  it('leaves the accessors and the images alone, since they address by index', async () => {
    const before = sample().json;
    const rewritten = await rewriteGlb(sample(), options(shrink));

    expect(rewritten?.json.accessors).toEqual(before.accessors);
    expect(rewritten?.json.images).toEqual(before.images);
  });

  it('says nothing changed when no image was worth scaling', async () => {
    // `null` is "serve the source". Writing an identical copy would double the
    // largest files in the project on disk for no gain at all.
    expect(await rewriteGlb(sample(), options())).toBeNull();
    expect(await rewriteGlb({ json: { buffers: [{ byteLength: 0 }] }, bin: Buffer.alloc(0) }, options(shrink)))
      .toBeNull();
  });

  it('refuses a meshopt-compressed file rather than corrupting it', async () => {
    // Its `bufferView.extensions` entry addresses the blob directly rather than
    // through the view it hangs off, so moving views and rewriting only their
    // own offsets leaves it pointing at the wrong bytes — and the geometry
    // decodes into noise with nothing in the file to say why.
    const { json, bin } = sample({ extensionsUsed: ['EXT_meshopt_compression'] });
    expect(await rewriteGlb({ json, bin }, options(shrink))).toBeNull();
  });

  it('refuses a file whose bytes are not all in it', async () => {
    const external = sample({ buffers: [{ byteLength: 10, uri: 'scene.bin' }] });
    expect(await rewriteGlb(external, options(shrink))).toBeNull();
  });
});

/*
 * Narrowing the indices.
 *
 * The bytes an accessor addresses move when an accessor *before it in the same
 * view* gets shorter, which is the whole difference between this and replacing
 * an image: a view is no longer a span to copy, it is a list of accessors to
 * lay out again. Every test below reads its numbers back through the document
 * — component type, view offset, accessor offset — because that is the only
 * thing that catches an offset which is wrong but plausible.
 */

const UNSIGNED_INT = 5125;
const UNSIGNED_SHORT = 5123;

function uint32(values: readonly number[]): Buffer {
  const out = Buffer.alloc(values.length * 4);
  values.forEach((value, at) => out.writeUInt32LE(value, at * 4));
  return out;
}

/** Two index accessors sharing one view, then an image. */
const NARROW = [0, 1, 2, 65535, 4, 5] as const;
const WIDE = [6, 7, 65536] as const;

function indexed(over: Partial<GltfJson> = {}): GlbContents {
  const narrow = uint32(NARROW);
  const wide = uint32(WIDE);
  const bin = Buffer.concat([narrow, wide, FIRST]);

  const json: GltfJson = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: narrow.length + wide.length },
      { buffer: 0, byteOffset: narrow.length + wide.length, byteLength: FIRST.length },
    ],
    accessors: [
      { bufferView: 0, byteOffset: 0, componentType: UNSIGNED_INT, count: NARROW.length, type: 'SCALAR' },
      {
        bufferView: 0,
        byteOffset: narrow.length,
        componentType: UNSIGNED_INT,
        count: WIDE.length,
        type: 'SCALAR',
      },
    ],
    meshes: [{ primitives: [{ indices: 0 }, { indices: 1 }] }],
    images: [{ bufferView: 1, mimeType: 'image/png' }],
    ...over,
  };
  return { json, bin };
}

/** The numbers an accessor holds, found the way a loader would find them. */
function indicesOf(contents: GlbContents | null, at: number): number[] {
  const accessor = contents?.json.accessors?.[at];
  const view = contents?.json.bufferViews?.[accessor?.bufferView ?? -1];
  if (!contents || !accessor || !view) return [];

  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const wide = accessor.componentType === UNSIGNED_INT;
  return Array.from({ length: accessor.count }, (_, index) =>
    wide ? contents.bin.readUInt32LE(start + index * 4) : contents.bin.readUInt16LE(start + index * 2),
  );
}

describe('narrowing the indices', () => {
  it('halves the ones that fit and leaves the ones that do not', async () => {
    const rewritten = await rewriteGlb(indexed(), options());

    expect(rewritten?.json.accessors?.[0]?.componentType).toBe(UNSIGNED_SHORT);
    // One value at 65536 is enough. Narrowing it would wrap it to 0 — a
    // triangle quietly pointing at the wrong vertex, which is the failure this
    // whole file is careful about.
    expect(rewritten?.json.accessors?.[1]?.componentType).toBe(UNSIGNED_INT);
  });

  it('still reads back the same numbers, both of them', async () => {
    const rewritten = await rewriteGlb(indexed(), options());

    expect(indicesOf(rewritten, 0)).toEqual([...NARROW]);
    // The one that moved: it sat after an accessor that halved, so its offset
    // inside the view is not the one it arrived with.
    expect(indicesOf(rewritten, 1)).toEqual([...WIDE]);
    expect(rewritten?.json.accessors?.[1]?.byteOffset).not.toBe(indexed().json.accessors?.[1]?.byteOffset);
  });

  it('restates the view and the buffer, which are both shorter now', async () => {
    const source = indexed();
    const rewritten = await rewriteGlb(source, options());

    expect(rewritten?.json.bufferViews?.[0]?.byteLength).toBe(
      NARROW.length * 2 + WIDE.length * 4,
    );
    expect(rewritten?.json.buffers?.[0]?.byteLength).toBe(rewritten?.bin.length);
    expect(rewritten?.bin.length).toBeLessThan(source.bin.length);
  });

  it('keeps every view on a four-byte boundary, and every accessor inside one', async () => {
    const rewritten = await rewriteGlb(indexed(), options());

    for (const view of rewritten?.json.bufferViews ?? []) {
      expect(assertDefined(view.byteOffset, 'its offset') % 4).toBe(0);
    }
    for (const accessor of rewritten?.json.accessors ?? []) {
      expect((accessor.byteOffset ?? 0) % 4).toBe(0);
    }
  });

  it('narrows an accessor two primitives share, once', async () => {
    const shared = indexed({ meshes: [{ primitives: [{ indices: 0 }, { indices: 0 }] }] });
    const rewritten = await rewriteGlb(shared, options());

    expect(rewritten?.json.accessors?.[0]?.componentType).toBe(UNSIGNED_SHORT);
    expect(indicesOf(rewritten, 0)).toEqual([...NARROW]);
  });

  it('scales the images in the same pass', async () => {
    const rewritten = await rewriteGlb(indexed(), options(() => Buffer.from('SM')));

    expect(indicesOf(rewritten, 0)).toEqual([...NARROW]);
    expect(bytesOf(rewritten, 1)).toEqual(Buffer.from('SM'));
  });

  it('says nothing changed when every index already fits its width', async () => {
    const already = indexed({
      meshes: [{ primitives: [{ indices: 1 }] }],
      images: [],
    });
    // Accessor 1 holds 65536, so there is nothing to narrow and no image to
    // scale: writing an identical copy of a large model would be the one thing
    // worse than leaving it alone.
    expect(await rewriteGlb(already, options())).toBeNull();
  });
});

describe('the views it will not repack', () => {
  /*
   * Each of these leaves the file readable rather than refusing it: the view is
   * carried over byte for byte, the rest of the document is still rebuilt, and
   * an index that could not be narrowed is only an index that stayed wide.
   *
   * So each one scales an image, to make the rewrite actually happen. A test
   * that only asserted `null` would pass just as well against a version that
   * refused the whole file, which is a different behaviour.
   */

  const bothViews: Partial<GltfJson> = {
    images: [
      { bufferView: 0, mimeType: 'image/png' },
      { bufferView: 1, mimeType: 'image/png' },
    ],
  };

  /** Asserts the index accessors came through exactly as they arrived. */
  function untouched(rewritten: GlbContents | null): void {
    expect(rewritten).not.toBeNull();
    expect(rewritten?.json.accessors?.[0]?.componentType).toBe(UNSIGNED_INT);
    expect(rewritten?.json.accessors?.[1]?.componentType).toBe(UNSIGNED_INT);
    expect(indicesOf(rewritten, 0)).toEqual([...NARROW]);
    expect(indicesOf(rewritten, 1)).toEqual([...WIDE]);
  }

  it('leaves a view an image also addresses, and does not scale that image either', async () => {
    // The dangerous overlap, and repacking is not the half that bites: a scaled
    // image is a *different length*, so the accessor's offset would land in the
    // middle of a JPEG. Neither half happens — while the other image, on a view
    // of its own, is scaled as usual.
    const rewritten = await rewriteGlb(indexed(bothViews), options(() => Buffer.from('SM')));

    untouched(rewritten);
    expect(viewAt(rewritten, 0).byteLength).toBe(indexed().json.bufferViews?.[0]?.byteLength);
    expect(bytesOf(rewritten, 1)).toEqual(Buffer.from('SM'));
  });

  it('leaves a genuinely interleaved view alone', async () => {
    // Accessors take turns inside one stride there; laying them out end to end
    // would be a different file. Eight and not four: a stride of *exactly* one
    // element is what the spec asks for whenever two accessors share a view,
    // the data under it is already contiguous, and refusing that one would
    // refuse the ordinary shape every exporter writes.
    const interleaved = indexed();
    viewAt(interleaved, 0).byteStride = 8;

    untouched(await rewriteGlb(interleaved, options(() => Buffer.from('SM'))));
  });

  it('repacks a view whose stride is exactly one element', async () => {
    const decorative = indexed();
    viewAt(decorative, 0).byteStride = 4;
    const rewritten = await rewriteGlb(decorative, options());

    expect(rewritten?.json.accessors?.[0]?.componentType).toBe(UNSIGNED_SHORT);
    expect(indicesOf(rewritten, 0)).toEqual([...NARROW]);
    // And the stride goes: indices are tightly packed, and the spec says a view
    // used for them must not declare one.
    expect(rewritten?.json.bufferViews?.[0]?.byteStride).toBeUndefined();
  });

  it('leaves a view carrying its own extension alone', async () => {
    const extended = indexed();
    viewAt(extended, 0).extensions = { EXT_something: {} };

    untouched(await rewriteGlb(extended, options(() => Buffer.from('SM'))));
  });

  it('repacks nothing at all once one accessor is sparse', async () => {
    // A sparse accessor keeps its indices and its values in other views, at
    // offsets it holds itself and this does not follow. One is enough to stop
    // every repack in the file — they are unheard of in models, so the blunt
    // answer costs nothing and a subtle one could move bytes it points at.
    const sparse = indexed();
    accessorAt(sparse, 1).sparse = { count: 1 };

    untouched(await rewriteGlb(sparse, options(() => Buffer.from('SM'))));
  });
});

/*
 * Quantising the normals.
 *
 * The first loss this file takes, and the first thing an author can turn off.
 * A signed byte stores a direction to about half a degree — invisible on a
 * scanned surface, and the reason the switch exists for the one where it is
 * not.
 *
 * What makes it more than a component-type change: a normal of four bytes can
 * no longer share a view with a position of twelve, because glTF allows one
 * stride per view. So the view splits, and the tests below are mostly about
 * everything else still addressing what it addressed.
 */

const BYTE = 5120;
const FLOAT = 5126;
const quantising: RewriteOptions = {
  scaleImage: async () => null,
  quantizeNormals: true,
  quantizePositions: false,
  quantizeTexCoords: false,
  encodeGeometry: null,
};

/** A position and a normal per vertex, sharing one view the way exporters write it. */
function meshed(normals: readonly (readonly [number, number, number])[]): GlbContents {
  const positions = Buffer.alloc(normals.length * 12);
  normals.forEach((_, at) => {
    positions.writeFloatLE(at, at * 12);
    positions.writeFloatLE(at * 2, at * 12 + 4);
    positions.writeFloatLE(at * 3, at * 12 + 8);
  });
  const directions = Buffer.alloc(normals.length * 12);
  normals.forEach(([x, y, z], at) => {
    directions.writeFloatLE(x, at * 12);
    directions.writeFloatLE(y, at * 12 + 4);
    directions.writeFloatLE(z, at * 12 + 8);
  });
  const bin = Buffer.concat([positions, directions]);

  const json: GltfJson = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: bin.length }],
    // One view, one stride, two accessors laid end to end — the shape the
    // reference model actually has.
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.length, byteStride: 12 }],
    accessors: [
      {
        bufferView: 0,
        byteOffset: 0,
        componentType: FLOAT,
        count: normals.length,
        type: 'VEC3',
        min: [0, 0, 0],
        max: [normals.length, normals.length * 2, normals.length * 3],
      },
      { bufferView: 0, byteOffset: positions.length, componentType: FLOAT, count: normals.length, type: 'VEC3' },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 } }] }],
  };
  return { json, bin };
}

const UNIT: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0.5773502691896258, 0.5773502691896258, 0.5773502691896258],
];

/** What an accessor's components read back as, denormalised the way a loader does. */
function vectorsOf(contents: GlbContents | null, at: number): number[][] {
  const accessor = contents?.json.accessors?.[at];
  const view = contents?.json.bufferViews?.[accessor?.bufferView ?? -1];
  if (!contents || !accessor || !view) return [];

  const size = accessor.componentType === BYTE ? 1 : 4;
  const step = view.byteStride ?? size * 3;
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  return Array.from({ length: accessor.count }, (_, index) =>
    [0, 1, 2].map((component) => {
      const from = start + index * step + component * size;
      if (accessor.componentType !== BYTE) return contents.bin.readFloatLE(from);
      return Math.max(contents.bin.readInt8(from) / 127, -1);
    }),
  );
}

describe('quantising the normals', () => {
  it('stores a direction in a byte, to about half a degree', async () => {
    const rewritten = await rewriteGlb(meshed(UNIT), quantising);

    expect(rewritten?.json.accessors?.[1]?.componentType).toBe(BYTE);
    expect(rewritten?.json.accessors?.[1]?.normalized).toBe(true);
    expectClose(vectorsOf(rewritten, 1), UNIT, 2);
  });

  it('gives the normals a view of their own, appended so no index moves', async () => {
    const rewritten = await rewriteGlb(meshed(UNIT), quantising);
    const views = rewritten?.json.bufferViews ?? [];

    // Four bytes a normal, three of them used: a stride has to be a multiple of
    // four, so the pad byte is the format's price and not a mistake.
    expect(views).toHaveLength(2);
    expect(rewritten?.json.accessors?.[1]?.bufferView).toBe(1);
    expect(views[1]?.byteStride).toBe(4);
    expect(views[1]?.byteLength).toBe(UNIT.length * 4);

    // The positions kept the view they were in, and the stride that goes with
    // them. Anything naming view 0 still means what it meant.
    expect(rewritten?.json.accessors?.[0]?.bufferView).toBe(0);
    expect(views[0]?.byteStride).toBe(12);
  });

  it('leaves the positions reading exactly as they did', async () => {
    const source = meshed(UNIT);
    const rewritten = await rewriteGlb(source, quantising);

    expect(vectorsOf(rewritten, 0)).toEqual(vectorsOf(source, 0));
  });

  it('declares the extension as required, not merely used', async () => {
    // A reader that does not know it cannot make sense of a byte where it
    // expects a float, so `extensionsUsed` alone would be a lie of omission.
    const rewritten = await rewriteGlb(meshed(UNIT), quantising);

    expect(rewritten?.json.extensionsUsed).toContain('KHR_mesh_quantization');
    expect(rewritten?.json.extensionsRequired).toContain('KHR_mesh_quantization');
  });

  it('restates min and max in the units it stored, where the file had them', async () => {
    const source = meshed(UNIT);
    accessorAt(source, 1).min = [-1, -1, -1];
    accessorAt(source, 1).max = [1, 1, 1];
    const rewritten = await rewriteGlb(source, quantising);

    // Integers, because that is what the accessor now holds, and three reads
    // these to build a bounding box.
    expect(rewritten?.json.accessors?.[1]?.min).toEqual([0, -127, 0]);
    expect(rewritten?.json.accessors?.[1]?.max).toEqual([127, 73, 127]);
    // The position accessor's own bounds are untouched.
    expect(rewritten?.json.accessors?.[0]?.min).toEqual([0, 0, 0]);
  });

  it('adds no bounds to an accessor that carried none', async () => {
    const rewritten = await rewriteGlb(meshed(UNIT), quantising);

    expect(rewritten?.json.accessors?.[1]?.min).toBeUndefined();
  });

  it('refuses a normal that is not a unit vector', async () => {
    // A signed byte is read back as `value / 127`, so a normal 1.4 long comes
    // back at 1.0 and the surface is lit differently. Nothing downstream would
    // report it — the model would simply look a little wrong.
    const stretched = meshed([...UNIT.slice(0, 3), [1.4, 0, 0]]);

    expect(await rewriteGlb(stretched, quantising)).toBeNull();
  });

  it('refuses a normal of no length at all', async () => {
    expect(await rewriteGlb(meshed([...UNIT.slice(0, 3), [0, 0, 0]]), quantising)).toBeNull();
  });

  it('does nothing when the author turned it off', async () => {
    expect(await rewriteGlb(meshed(UNIT), {
        scaleImage: async () => null,
        quantizeNormals: false,
        quantizePositions: false,
        quantizeTexCoords: false,
        encodeGeometry: null,
      })).toBeNull();
  });
});

/*
 * Compressing the geometry.
 *
 * Lossless, unlike the two before it: what the decoder hands back is what went
 * in, byte for byte. What is new here is *where the bytes are*. A compressed
 * view goes on describing what comes out of the decoder — its length, its
 * stride, the accessors inside it — while pointing at a second buffer that
 * holds nothing at all, and its extension names the real, compressed bytes back
 * in the blob. Two address spaces in one file, and most of these tests are
 * about keeping them apart.
 */

/** Stands in for the encoder: short. */
const fakeEncoder: GeometryEncoder = () => Buffer.from('Z');

/** The same, and it says what it was asked for. */
function recorded(): { calls: readonly string[]; encode: GeometryEncoder } {
  const calls: string[] = [];
  return {
    calls,
    encode: (source, count, size, mode) => {
      calls.push(`${mode} count=${count} size=${size} in=${source.length}`);
      return fakeEncoder(source, count, size, mode);
    },
  };
}

const compressing = (encodeGeometry: GeometryEncoder | null = fakeEncoder): RewriteOptions => ({
  scaleImage: async () => null,
  quantizeNormals: false,
  quantizePositions: false,
  quantizeTexCoords: false,
  encodeGeometry,
});

/** Indices in one view, positions in another — the shape a primitive has. */
function compressible(indices: readonly number[] = [0, 1, 2, 2, 1, 3]): GlbContents {
  const index = Buffer.alloc(indices.length * 4);
  indices.forEach((value, at) => index.writeUInt32LE(value, at * 4));
  const vertices = Math.max(...indices) + 1;
  const positions = Buffer.alloc(vertices * 12);
  for (let at = 0; at < vertices * 3; at++) positions.writeFloatLE(at, at * 4);
  const bin = Buffer.concat([index, positions]);

  return {
    bin,
    json: {
      asset: { version: '2.0' },
      buffers: [{ byteLength: bin.length }],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: index.length },
        { buffer: 0, byteOffset: index.length, byteLength: positions.length, byteStride: 12 },
      ],
      accessors: [
        { bufferView: 0, byteOffset: 0, componentType: 5125, count: indices.length, type: 'SCALAR' },
        { bufferView: 1, byteOffset: 0, componentType: FLOAT, count: vertices, type: 'VEC3' },
      ],
      meshes: [{ primitives: [{ indices: 0, attributes: { POSITION: 1 } }] }],
    },
  };
}

interface Compressed {
  readonly buffer: number;
  readonly byteOffset: number;
  readonly byteLength: number;
  readonly count: number;
  readonly byteStride: number;
  readonly mode: EncodeMode;
}

function isCompressed(value: unknown): value is Compressed {
  return (
    isRecord(value) &&
    ['buffer', 'byteOffset', 'byteLength', 'count', 'byteStride'].every((field) => checks.number.is(value[field])) &&
    (value['mode'] === 'ATTRIBUTES' || value['mode'] === 'TRIANGLES')
  );
}

/** What a view says of its compressed bytes, or `undefined` for one that holds its own. */
function meshopt(view: GltfView | undefined): Compressed | undefined {
  const held = view?.extensions?.['EXT_meshopt_compression'];
  if (held === undefined) return undefined;
  if (!isCompressed(held)) throw new Error(`No decoder reads ${JSON.stringify(held)}`);
  return held;
}

describe('compressing the geometry', () => {
  it('asks for triangles on the indices and attributes on everything else', async () => {
    const { calls, encode } = recorded();
    await rewriteGlb(compressible(), compressing(encode));

    // Six indices narrowed to two bytes each, and four positions of twelve.
    expect(calls).toEqual([
      'TRIANGLES count=6 size=2 in=12',
      'ATTRIBUTES count=4 size=12 in=48',
    ]);
  });

  it('leaves the view describing what comes out, not what is stored', async () => {
    const rewritten = await rewriteGlb(compressible(), compressing());
    const view = rewritten?.json.bufferViews?.[0];

    // The length and the offset are the decoder's output, in the buffer that
    // holds nothing. A loader reads accessors against those, and would find
    // rubbish if they described the compressed bytes instead.
    expect(view?.buffer).toBe(1);
    expect(view?.byteLength).toBe(12);
    expect(meshopt(view)).toEqual({
      buffer: 0,
      byteOffset: 0,
      byteLength: 1,
      count: 6,
      byteStride: 2,
      mode: 'TRIANGLES',
    });
  });

  it('declares a fallback buffer, which is a length and nothing else', async () => {
    const rewritten = await rewriteGlb(compressible(), compressing());

    expect(rewritten?.json.buffers?.[1]).toEqual({
      byteLength: 60,
      extensions: { EXT_meshopt_compression: { fallback: true } },
    });
    // The blob itself now holds only what is really there.
    expect(rewritten?.json.buffers?.[0]?.byteLength).toBe(rewritten?.bin.length);
  });

  it('declares the extension as required', async () => {
    const rewritten = await rewriteGlb(compressible(), compressing());

    expect(rewritten?.json.extensionsRequired).toContain('EXT_meshopt_compression');
    expect(rewritten?.json.extensionsUsed).toContain('EXT_meshopt_compression');
  });

  it('compresses a view nothing else was going to touch', async () => {
    // The point of laying every view out again: the texture coordinates of the
    // reference model are rewritten by nothing at all, and are 14.98 MB.
    const { calls, encode } = recorded();
    const rewritten = await rewriteGlb(meshed(UNIT), compressing(encode));

    expect(calls).toEqual(['ATTRIBUTES count=8 size=12 in=96']);
    expect(meshopt(rewritten?.json.bufferViews?.[0])?.mode).toBe('ATTRIBUTES');
  });

  it('stores a stream the encoder made no smaller', async () => {
    // A view is never made bigger by being compressed.
    const rewritten = await rewriteGlb(compressible(), compressing(() => Buffer.alloc(4096)));

    expect(meshopt(rewritten?.json.bufferViews?.[0])).toBeUndefined();
    expect(rewritten?.json.buffers).toHaveLength(1);
    expect(rewritten?.json.extensionsRequired ?? []).not.toContain('EXT_meshopt_compression');
  });

  it('leaves an index count that is not whole triangles', async () => {
    // Four indices is a line list wearing the wrong name, and the triangle
    // codec would be describing it as something it is not.
    const { calls, encode } = recorded();
    await rewriteGlb(compressible([0, 1, 2, 3]), compressing(encode));

    expect(calls).toEqual(['ATTRIBUTES count=4 size=12 in=48']);
  });

  it('leaves no gap between two runs of the same width', async () => {
    /*
     * Nine indices then three, both whole triangles, both in one view. Nine of
     * two bytes is eighteen, which four does not divide — so padding the next
     * accessor out to four would put a two-byte hole in the middle, and a
     * stream with a hole in it is one where `count * size` is no longer the
     * length. The encoder would be told a smaller count and would describe the
     * wrong bytes.
     *
     * The reference model does this 44 times over: the layout before this one
     * left 46 bytes of padding across its index accessors.
     */
    const runs = [0, 1, 2, 2, 1, 3, 3, 1, 0, 1, 2, 3];
    const index = Buffer.alloc(runs.length * 4);
    runs.forEach((value, at) => index.writeUInt32LE(value, at * 4));
    const positions = Buffer.alloc(4 * 12);
    for (let at = 0; at < 12; at++) positions.writeFloatLE(at, at * 4);
    const bin = Buffer.concat([index, positions]);

    const { calls, encode } = recorded();
    await rewriteGlb(
      {
        bin,
        json: {
          asset: { version: '2.0' },
          buffers: [{ byteLength: bin.length }],
          bufferViews: [
            { buffer: 0, byteOffset: 0, byteLength: index.length },
            { buffer: 0, byteOffset: index.length, byteLength: positions.length, byteStride: 12 },
          ],
          accessors: [
            { bufferView: 0, byteOffset: 0, componentType: UNSIGNED_INT, count: 9, type: 'SCALAR' },
            { bufferView: 0, byteOffset: 36, componentType: UNSIGNED_INT, count: 3, type: 'SCALAR' },
            { bufferView: 1, byteOffset: 0, componentType: FLOAT, count: 4, type: 'VEC3' },
          ],
          meshes: [
            {
              primitives: [
                { indices: 0, attributes: { POSITION: 2 } },
                { indices: 1, attributes: { POSITION: 2 } },
              ],
            },
          ],
        },
      },
      compressing(encode),
    );

    // Twelve indices, twenty-four bytes: no hole anywhere in them.
    expect(calls).toContain('TRIANGLES count=12 size=2 in=24');
  });

  it('leaves the images alone', async () => {
    const rewritten = await rewriteGlb(indexed(), compressing());
    const image = rewritten?.json.bufferViews?.[1];

    expect(meshopt(image)).toBeUndefined();
    expect(image?.buffer).toBe(0);
  });
});

describe('what the real decoder gives back', () => {
  /*
   * The test that proves the declaration and not just the plumbing. `count`,
   * `byteStride` and `mode` are what the decoder is handed; get any of them
   * wrong and it returns the wrong number of the wrong things, with nothing in
   * the file to say so.
   *
   * Vertex data comes back byte for byte. Triangles do not, quite: the codec
   * starts each one at whichever corner codes smallest, so the comparison has
   * to be made on triangles rather than on bytes. It is a rotation and never a
   * mirror — counted over the reference scan's 1,982,017 triangles — so the
   * winding, and everything that depends on it, is unchanged.
   */

  /** A triangle written from its smallest corner: a rotation matches, a mirror does not. */
  function triangles(bytes: Buffer): string[] {
    const out: string[] = [];
    for (let at = 0; at + 6 <= bytes.length; at += 6) {
      const corners = [0, 2, 4].map((c) => bytes.readUInt16LE(at + c));
      const first = corners.indexOf(Math.min(...corners));
      out.push([0, 1, 2].map((step) => corners[(first + step) % 3]).join(','));
    }
    return out;
  }
  beforeAll(async () => {
    await MeshoptEncoder.ready;
    await MeshoptDecoder.ready;
  });

  const real = (source: Buffer, count: number, size: number, mode: EncodeMode): Buffer =>
    Buffer.from(MeshoptEncoder.encodeGltfBuffer(new Uint8Array(source), count, size, mode));

  /**
   * A strip of triangles, big enough that compressing it is worth doing.
   *
   * Twelve bytes of indices do not compress — a codec has a header, and the
   * guard against a view coming out larger correctly refuses them. Which is
   * itself the reason this fixture exists rather than the small one.
   */
  const strip = Array.from({ length: 900 }, (_, at) => at % 3 === 2 ? (at % 400) + 1 : at % 400);

  it('hands back exactly what was stored, view by view', async () => {
    const plain = await rewriteGlb(compressible(strip), compressing(null));
    const packed = await rewriteGlb(compressible(strip), compressing(real));

    const { json, bin } = assertDefined(packed, 'the file compressed');
    expect(json.bufferViews).toHaveLength(2);
    for (const [index, view] of (json.bufferViews ?? []).entries()) {
      const { count, byteStride, byteOffset, byteLength, mode } = assertDefined(meshopt(view), 'its extension');

      const decoded = new Uint8Array(count * byteStride);
      const stored = new Uint8Array(bin.subarray(byteOffset, byteOffset + byteLength));
      MeshoptDecoder.decodeGltfBuffer(decoded, count, byteStride, stored, mode);

      const want = bytesOf(plain, index);
      expect(decoded.length).toBe(view.byteLength);

      if (mode === 'TRIANGLES') expect(triangles(Buffer.from(decoded))).toEqual(triangles(want));
      else expect(Buffer.from(decoded)).toEqual(want);
    }
  });
});

/*
 * Quantising the positions.
 *
 * The one conversion that cannot be made in the accessor alone. A signed short
 * holds a number between minus one and one, so a place has to be scaled and
 * moved back into metres by something — and glTF has no transform below a node.
 *
 * That something is a **wrapper node**, a child carrying the factor, rather
 * than the node that already holds the mesh. The difference only shows up under
 * an animation: a channel writing the parent's scale would take the factor with
 * it and collapse the model, and nothing in the file would say why.
 */

const SHORT = 5122;

/** A mesh on a node, positioned somewhere well away from the origin. */
function placed(
  points: readonly (readonly [number, number, number])[],
  node: Record<string, unknown> = {},
): GlbContents {
  const positions = Buffer.alloc(points.length * 12);
  points.forEach(([x, y, z], at) => {
    positions.writeFloatLE(x, at * 12);
    positions.writeFloatLE(y, at * 12 + 4);
    positions.writeFloatLE(z, at * 12 + 8);
  });

  return {
    bin: positions,
    json: {
      asset: { version: '2.0' },
      buffers: [{ byteLength: positions.length }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.length, byteStride: 12 }],
      accessors: [
        {
          bufferView: 0,
          byteOffset: 0,
          componentType: FLOAT,
          count: points.length,
          type: 'VEC3',
          min: [0, 0, 0],
          max: [1, 1, 1],
        },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      nodes: [{ mesh: 0, ...node }],
      scenes: [{ nodes: [0] }],
    },
  };
}

const CORNERS = [
  [10, 20, 30],
  [12, 20, 30],
  [10, 24, 30],
  [12, 24, 36],
] as const;

const shortening: RewriteOptions = {
  scaleImage: async () => null,
  quantizeNormals: false,
  quantizePositions: true,
  quantizeTexCoords: false,
  encodeGeometry: null,
};

/** Where a point ends up once the wrapper has put it back. */
function restored(contents: GlbContents | null, wrapper: number): number[][] {
  const node = contents?.json.nodes?.[wrapper];
  const translation = node?.['translation'];
  const scale = node?.['scale'];
  const accessor = contents?.json.accessors?.[0];
  const view = contents?.json.bufferViews?.[accessor?.bufferView ?? -1];
  if (!contents || !accessor || !view) return [];
  if (!checks.vec3.is(translation) || !checks.vec3.is(scale)) return [];

  const step = view.byteStride ?? 6;
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  return Array.from({ length: accessor.count }, (_, index) =>
    scale.map((factor, component) => {
      const stored = contents.bin.readInt16LE(start + index * step + component * 2);
      return Math.max(stored / 32767, -1) * factor + assertDefined(translation[component], 'the place of the box');
    }),
  );
}

describe('quantising the positions', () => {
  it('puts every point back where it was, to within a short', async () => {
    const rewritten = await rewriteGlb(placed(CORNERS), shortening);

    expect(rewritten?.json.accessors?.[0]?.componentType).toBe(SHORT);
    expect(rewritten?.json.accessors?.[0]?.normalized).toBe(true);
    expectClose(restored(rewritten, 1), CORNERS, 3);
  });

  it('hangs the factor on a wrapper, not on the node that was already there', async () => {
    const rewritten = await rewriteGlb(placed(CORNERS, { name: 'Trunk', scale: [2, 2, 2] }), shortening);
    const [node, wrapper] = rewritten?.json.nodes ?? [];

    // The original keeps its name, its scale and its index; it has handed the
    // mesh down and gained a child. An animation writing its scale now moves
    // the mesh, which is what it meant to do, and leaves the factor alone.
    expect(node).toEqual({ name: 'Trunk', scale: [2, 2, 2], children: [1] });
    expect(wrapper).toEqual({ mesh: 0, translation: [11, 22, 33], scale: [1, 2, 3] });
  });

  it('gives two nodes carrying one mesh the same wrapper', async () => {
    const source = placed(CORNERS);
    source.json.nodes?.push({ mesh: 0, translation: [100, 0, 0] });
    source.json['scenes'] = [{ nodes: [0, 1] }];
    const rewritten = await rewriteGlb(source, shortening);
    const nodes = rewritten?.json.nodes ?? [];

    // The box belongs to the mesh, so both wrappers say the same thing.
    expect(nodes).toHaveLength(4);
    expect(nodes[2]).toEqual(nodes[3]);
    expect(nodes[0]?.children).toEqual([2]);
    expect(nodes[1]?.children).toEqual([3]);
  });

  it('restates min and max in the units it stored', async () => {
    const rewritten = await rewriteGlb(placed(CORNERS), shortening);

    expect(rewritten?.json.accessors?.[0]?.min).toEqual([-32767, -32767, -32767]);
    expect(rewritten?.json.accessors?.[0]?.max).toEqual([32767, 32767, 32767]);
  });

  it('survives a mesh that is flat on one axis', async () => {
    /*
     * Half of nothing is nothing, and a scale with a zero in it is a matrix
     * that cannot be inverted. The positions would still come back — zero
     * times zero plus the centre is the centre — which is exactly why this
     * asserts the scale as well: what breaks is the *normal* matrix, three's
     * inverse transpose of it, and the surface goes to NaN rather than moving.
     */
    const flat = [
      [5, 7, 2],
      [9, 7, 2],
      [5, 11, 2],
    ] as const;
    const rewritten = await rewriteGlb(placed(flat), shortening);
    const scale = rewritten?.json.nodes?.[1]?.['scale'];

    expect(checks.vec3.is(scale) && scale.every((value) => value !== 0)).toBe(true);
    expectClose(restored(rewritten, 1), flat, 4);
  });

  it('refuses a skinned mesh, whose node transform is ignored', async () => {
    // glTF says the skinned mesh node's own transform does not apply — so a
    // wrapper above it would do nothing and the model would be drawn at the
    // size of a unit cube.
    const source = placed(CORNERS, { skin: 0 });
    source.json['skins'] = [{ joints: [0] }];

    expect(await rewriteGlb(source, shortening)).toBeNull();
  });

  it('refuses a mesh with morph targets', async () => {
    // A target is a displacement in the mesh's own space; scaling the base and
    // not the targets pulls the shape apart the moment the morph is applied.
    const source = placed(CORNERS);
    assertDefined(source.json.meshes?.[0]?.primitives?.[0], 'its primitive').targets = [{ POSITION: 0 }];

    expect(await rewriteGlb(source, shortening)).toBeNull();
  });

  it('refuses a mesh no node carries', async () => {
    const source = placed(CORNERS);
    source.json.nodes = [];

    expect(await rewriteGlb(source, shortening)).toBeNull();
  });

  it('refuses a position two meshes share, which would need two boxes', async () => {
    const source = placed(CORNERS);
    source.json.meshes?.push({ primitives: [{ attributes: { POSITION: 0 } }] });
    source.json.nodes?.push({ mesh: 1 });

    expect(await rewriteGlb(source, shortening)).toBeNull();
  });

  it('does nothing when the author turned it off', async () => {
    expect(await rewriteGlb(placed(CORNERS), { ...shortening, quantizePositions: false })).toBeNull();
  });
});

/*
 * Quantising the texture coordinates.
 *
 * The one conversion that had to be made *smaller* than the task asked for.
 *
 * A coordinate inside the unit square is the easy half: a normalised unsigned
 * short holds it directly, which is plain glTF and needs no extension and no
 * factor anywhere. A coordinate that tiles past one is the other half, and the
 * only place to put its factor is a `KHR_texture_transform` on the material —
 * which is precisely the thing `ModelComponent.materialId` lets an author
 * replace with a material of their own. That replacement would carry no
 * transform, would read the coordinates as the unit square they are not, and
 * would tile at half the scale with nothing anywhere to say why. So those keep
 * their floats.
 */

/** A quad with whatever texture coordinates a test wants on it. */
function textured(
  uv: readonly (readonly [number, number])[],
  name = 'TEXCOORD_0',
): GlbContents {
  const positions = Buffer.alloc(uv.length * 12);
  for (let at = 0; at < uv.length * 3; at++) positions.writeFloatLE(at, at * 4);
  const coordinates = Buffer.alloc(uv.length * 8);
  uv.forEach(([u, v], at) => {
    coordinates.writeFloatLE(u, at * 8);
    coordinates.writeFloatLE(v, at * 8 + 4);
  });
  const bin = Buffer.concat([positions, coordinates]);

  return {
    bin,
    json: {
      asset: { version: '2.0' },
      buffers: [{ byteLength: bin.length }],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: positions.length, byteStride: 12 },
        { buffer: 0, byteOffset: positions.length, byteLength: coordinates.length, byteStride: 8 },
      ],
      accessors: [
        { bufferView: 0, byteOffset: 0, componentType: FLOAT, count: uv.length, type: 'VEC3' },
        { bufferView: 1, byteOffset: 0, componentType: FLOAT, count: uv.length, type: 'VEC2' },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, [name]: 1 } }] }],
      nodes: [{ mesh: 0 }],
    },
  };
}

const INSIDE = [
  [0, 0],
  [1, 0],
  [0, 1],
  [0.25, 0.75],
] as const;

const mapping: RewriteOptions = {
  scaleImage: async () => null,
  quantizeNormals: false,
  quantizePositions: false,
  quantizeTexCoords: true,
  encodeGeometry: null,
};

/** What a loader reads back out of the coordinates. */
function coordinates(contents: GlbContents | null): number[][] {
  const accessor = contents?.json.accessors?.[1];
  const view = contents?.json.bufferViews?.[accessor?.bufferView ?? -1];
  if (!contents || !accessor || !view) return [];

  const short = accessor.componentType === UNSIGNED_SHORT;
  const step = view.byteStride ?? (short ? 4 : 8);
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  return Array.from({ length: accessor.count }, (_, index) =>
    [0, 1].map((component) => {
      const at = start + index * step + component * (short ? 2 : 4);
      return short ? contents.bin.readUInt16LE(at) / 65535 : contents.bin.readFloatLE(at);
    }),
  );
}

describe('quantising the texture coordinates', () => {
  it('stores a coordinate inside the unit square as the short it already is', async () => {
    const rewritten = await rewriteGlb(textured(INSIDE), mapping);

    expect(rewritten?.json.accessors?.[1]?.componentType).toBe(UNSIGNED_SHORT);
    expect(rewritten?.json.accessors?.[1]?.normalized).toBe(true);
    expectClose(coordinates(rewritten), INSIDE, 4);
  });

  it('adds no extension, because nothing has to be undone', async () => {
    // This is the whole point of stopping at the unit square. A normalised
    // short *is* the coordinate: plain glTF 2.0, no transform, nothing for a
    // material to know.
    const rewritten = await rewriteGlb(textured(INSIDE), mapping);

    expect(rewritten?.json.extensionsRequired ?? []).toEqual([]);
    expect(rewritten?.json.extensionsUsed ?? []).toEqual([]);
  });

  it('needs four bytes and no padding, which is a format WebGPU has', async () => {
    const rewritten = await rewriteGlb(textured(INSIDE), mapping);

    expect(rewritten?.json.bufferViews?.[1]?.byteStride).toBe(4);
    expect(rewritten?.json.bufferViews?.[1]?.byteLength).toBe(INSIDE.length * 4);
  });

  it('leaves a coordinate that tiles past one alone', async () => {
    const tiling = [...INSIDE.slice(0, 3), [2, 0]] as const;
    const rewritten = await rewriteGlb(textured(tiling), mapping);

    // Nothing else in this file changes, so there is no copy to write at all.
    expect(rewritten).toBeNull();
  });

  it('leaves a negative coordinate alone', async () => {
    expect(await rewriteGlb(textured([...INSIDE.slice(0, 3), [-0.5, 0]]), mapping)).toBeNull();
  });

  it('clamps a float that overshoots one by a rounding error', async () => {
    /*
     * Refusing the whole accessor over a rounding error would cost far more
     * than the fiftieth of a texel the clamp costs. And the clamp is not
     * decoration: at the edge of what the tolerance admits, 65535 × 1.000009
     * rounds to 65536, which is one more than an unsigned short holds — the
     * write throws rather than wrapping, so the tolerance and the clamp have to
     * agree with each other.
     */
    const nearly = [...INSIDE.slice(0, 3), [1 + 9e-6, -9e-6]] as const;
    const rewritten = await rewriteGlb(textured(nearly), mapping);

    expect(rewritten?.json.accessors?.[1]?.componentType).toBe(UNSIGNED_SHORT);
    expect(coordinates(rewritten)[3]).toEqual([1, 0]);
  });

  it('takes a second set as readily as the first', async () => {
    // A lightmap lives in `TEXCOORD_1` and is the set most likely to sit inside
    // the square. The rule is the same because neither needs anything applied.
    const rewritten = await rewriteGlb(textured(INSIDE, 'TEXCOORD_1'), mapping);

    expect(rewritten?.json.accessors?.[1]?.componentType).toBe(UNSIGNED_SHORT);
  });

  it('restates min and max in the units it stored', async () => {
    const rewritten = await rewriteGlb(textured(INSIDE), mapping);

    expect(rewritten?.json.accessors?.[1]?.min).toBeUndefined();
    const withBounds = textured(INSIDE);
    accessorAt(withBounds, 1).min = [0, 0];
    accessorAt(withBounds, 1).max = [1, 1];
    const bounded = await rewriteGlb(withBounds, mapping);

    expect(bounded?.json.accessors?.[1]?.min).toEqual([0, 0]);
    expect(bounded?.json.accessors?.[1]?.max).toEqual([65535, 65535]);
  });

  it('does nothing when the author turned it off', async () => {
    expect(await rewriteGlb(textured(INSIDE), { ...mapping, quantizeTexCoords: false })).toBeNull();
  });
});
