import { isRecord } from '@three-studio/core';

/*
 * The glTF document inside a `.glb`: as much of it as the copy reads, checked
 * once as the file opens, and what each of its accessors occupies in the blob.
 * Everything else in the document is carried over as it was found.
 */

/** How a buffer stores its numbers, by the format's own codes. */
export const BYTE = 5120;
const UNSIGNED_BYTE = 5121;
export const SHORT = 5122;
export const UNSIGNED_SHORT = 5123;
export const UNSIGNED_INT = 5125;
export const FLOAT = 5126;

/** What a compressed stream needs the file to declare. */
export const MESHOPT = 'EXT_meshopt_compression';

/** As much of an accessor as the copy has to understand. */
export interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
  normalized?: unknown;
  /** Read for whether it is there, never for what it says: the copy measures the numbers themselves. */
  min?: unknown;
  max?: unknown;
  /**
   * Declared only to be recognised. A sparse accessor keeps its indices and its
   * values in *other* views, addressed from here — so repacking any view could
   * move bytes it points at, and the copy refuses to repack anything at all
   * once one is present. See `repackableViews`.
   */
  sparse?: unknown;
}

export interface GltfBuffer {
  byteLength: number;
  uri?: unknown;
  extensions?: unknown;
}

export interface GltfView {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride?: number;
  extensions?: Record<string, unknown>;
}

export interface GltfPrimitive {
  indices?: number;
  attributes?: Record<string, number>;
  targets?: Record<string, number>[];
}

export interface GltfMesh {
  primitives?: GltfPrimitive[];
}

export interface GltfNode {
  mesh?: number;
  skin?: number;
  children?: number[];
  [key: string]: unknown;
}

export interface GltfImage {
  bufferView?: number;
  mimeType?: string;
}

/** As much of the glTF document as the copy has to understand. */
export interface GltfJson {
  buffers?: GltfBuffer[];
  bufferViews?: GltfView[];
  accessors?: GltfAccessor[];
  meshes?: GltfMesh[];
  nodes?: GltfNode[];
  images?: GltfImage[];
  extensionsUsed?: string[];
  extensionsRequired?: string[];
  [key: string]: unknown;
}

/** A `.glb` taken apart: its document and the blob its views address. */
export interface GlbContents {
  json: GltfJson;
  bin: Buffer;
}

// ------------------------------------------------------------------ the check

type Is = (value: unknown) => boolean;

/** Each field `T` names, with what it has to be: one added to the type and not checked does not compile. */
type FieldChecks<T> = { readonly [K in keyof T as string extends K ? never : number extends K ? never : K]-?: Is };

/** A record whose named fields are as said. It may hold others, which are not looked at. */
function holding<T>(fields: FieldChecks<T>): (value: unknown) => value is T {
  const checks = Object.entries<Is>(fields);
  return (value): value is T => isRecord(value) && checks.every(([name, is]) => is(value[name]));
}

/** A whole number from zero up, which every index, offset, length and count of the format is. */
const count: Is = (value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const text: Is = (value) => typeof value === 'string';
const anything: Is = () => true;
const maybe = (is: Is): Is => (value) => value === undefined || is(value);
const listOf = (is: Is): Is => (value) => Array.isArray(value) && value.every((item) => is(item));
const recordOf = (is: Is): Is => (value) => isRecord(value) && Object.values(value).every((item) => is(item));

/**
 * Whether what a file's JSON says is a document the copy can work from.
 *
 * Asked once, as the file opens, and of every field read after that: a `count`
 * that is no number would otherwise surface as an offset in the middle of the
 * blob, wrong but plausible, and as geometry rather than as an error.
 */
export const isGltfJson = holding<GltfJson>({
  buffers: maybe(listOf(holding<GltfBuffer>({ byteLength: count, uri: anything, extensions: anything }))),
  bufferViews: maybe(
    listOf(
      holding<GltfView>({
        buffer: count,
        byteOffset: maybe(count),
        byteLength: count,
        byteStride: maybe(count),
        extensions: maybe(isRecord),
      }),
    ),
  ),
  accessors: maybe(
    listOf(
      holding<GltfAccessor>({
        bufferView: maybe(count),
        byteOffset: maybe(count),
        componentType: count,
        count,
        type: text,
        normalized: anything,
        min: anything,
        max: anything,
        sparse: anything,
      }),
    ),
  ),
  meshes: maybe(
    listOf(
      holding<GltfMesh>({
        primitives: maybe(
          listOf(
            holding<GltfPrimitive>({
              indices: maybe(count),
              attributes: maybe(recordOf(count)),
              targets: maybe(listOf(recordOf(count))),
            }),
          ),
        ),
      }),
    ),
  ),
  nodes: maybe(listOf(holding<GltfNode>({ mesh: maybe(count), skin: maybe(count), children: maybe(listOf(count)) }))),
  images: maybe(listOf(holding<GltfImage>({ bufferView: maybe(count), mimeType: maybe(text) }))),
  extensionsUsed: maybe(listOf(text)),
  extensionsRequired: maybe(listOf(text)),
});

// ------------------------------------------------------------ sizes and places

/** Rounds up to the 4-byte boundary the format requires everywhere. */
export function aligned(length: number): number {
  return (length + 3) & ~3;
}

const COMPONENT_BYTES: ReadonlyMap<number, number> = new Map([
  [BYTE, 1],
  [UNSIGNED_BYTE, 1],
  [SHORT, 2],
  [UNSIGNED_SHORT, 2],
  [UNSIGNED_INT, 4],
  [FLOAT, 4],
]);

const COMPONENTS_PER_ELEMENT: ReadonlyMap<string, number> = new Map([
  ['SCALAR', 1],
  ['VEC2', 2],
  ['VEC3', 3],
  ['VEC4', 4],
  ['MAT2', 4],
  ['MAT3', 9],
  ['MAT4', 16],
]);

/**
 * How many bytes one element of an accessor occupies, or `null` for a layout
 * this does not claim to know.
 *
 * `null` is not an error, it is the answer that keeps the view it belongs to
 * untouched. The case it exists for: glTF pads every *column* of a `MAT2` or a
 * `MAT3` out to four bytes, so a `MAT3` of bytes is twelve bytes and not nine.
 * Reproducing that rule for matrices no exporter here writes would be a way to
 * get it subtly wrong; saying "not known" costs a view that was never going to
 * shrink anyway.
 */
export function elementBytes(accessor: GltfAccessor): number | null {
  const componentBytes = COMPONENT_BYTES.get(accessor.componentType);
  const components = COMPONENTS_PER_ELEMENT.get(accessor.type);
  if (componentBytes === undefined || components === undefined) return null;
  if ((accessor.type === 'MAT2' || accessor.type === 'MAT3') && componentBytes !== 4) return null;
  return components * componentBytes;
}

/** An accessor and its number, by which everything in a document names it. */
export interface NumberedAccessor {
  readonly at: number;
  readonly accessor: GltfAccessor;
}

/** A file opened to be written again: its document, its blob, and which accessors address which of its views. */
export interface OpenGlb {
  readonly json: GltfJson;
  readonly bin: Buffer;
  readonly views: readonly GltfView[];
  readonly accessors: readonly GltfAccessor[];
  readonly meshes: readonly GltfMesh[];
  /** The accessors of each view that has any, in the document's order. */
  readonly accessorsIn: ReadonlyMap<number, readonly NumberedAccessor[]>;
  /** The views whose accessors can be laid out again from scratch: see `repackableViews`. */
  readonly repackable: ReadonlySet<number>;
}

/** `null` for a file that is refused whole: see `canRebuild`. */
export function openGlb({ json, bin }: GlbContents): OpenGlb | null {
  if (!canRebuild(json)) return null;

  const { bufferViews: views = [], accessors = [], meshes = [] } = json;
  const accessorsIn = new Map<number, NumberedAccessor[]>();
  for (const [at, accessor] of accessors.entries()) {
    if (accessor.bufferView === undefined) continue;
    const found = accessorsIn.get(accessor.bufferView);
    if (found) found.push({ at, accessor });
    else accessorsIn.set(accessor.bufferView, [{ at, accessor }]);
  }
  return { json, bin, views, accessors, meshes, accessorsIn, repackable: repackableViews(json, accessorsIn) };
}

/**
 * Whether the blob can be rebuilt with different contents.
 *
 * **`EXT_meshopt_compression` is the one that must be refused.** Its
 * `bufferView.extensions` entry carries its own `buffer`, `byteOffset` and
 * `byteLength` addressing the blob *directly* rather than through the view it
 * hangs off — so a rebuild that moves views around and rewrites only their own
 * offsets leaves those pointing at the wrong bytes, and the geometry decodes
 * into noise. Nothing in the file would say so; it would simply come out wrong.
 *
 * A second buffer, or a buffer with a `uri`, means the bytes are not all here.
 */
function canRebuild({ extensionsUsed = [], buffers = [] }: GltfJson): boolean {
  if (extensionsUsed.includes(MESHOPT)) return false;
  return buffers.length === 1 && buffers.every(({ uri }) => uri === undefined);
}

/**
 * The views whose accessors can be laid out again from scratch.
 *
 * Repacking is what changing a component type costs: making one accessor
 * shorter moves every accessor after it inside the same view, so the view has
 * to be rebuilt from all of them and each one's `byteOffset` written again.
 *
 * The refusals, and what each would corrupt:
 *
 * - **a sparse accessor anywhere in the document.** Its indices and values
 *   live in other views at offsets it holds itself, and this does not follow
 *   them. One is enough to stop all repacking: they are unheard of in models,
 *   so the cost of the blunt answer is nothing and the cost of a subtle one
 *   would be geometry that decodes into the wrong shape.
 * - **a view an image also addresses.** Such a view is carried over untouched
 *   on both counts — the image is not scaled either, for the reason given
 *   where the images are scaled.
 * - **a view carrying its own extension**, for the reason `canRebuild`
 *   already gives about `EXT_meshopt_compression`.
 * - **a genuinely interleaved view.** A `byteStride` wider than one element
 *   means the accessors take turns inside it, and laying them out end to end
 *   would be a different file. A stride that is *exactly* one element is
 *   decorative — the spec asks for it whenever two accessors share a view —
 *   and the data under it is already contiguous, so that one is allowed.
 */
function repackableViews(
  { bufferViews = [], accessors = [], images = [] }: GltfJson,
  accessorsIn: ReadonlyMap<number, readonly NumberedAccessor[]>,
): ReadonlySet<number> {
  const found = new Set<number>();
  if (accessors.some((accessor) => accessor.sparse !== undefined)) return found;

  const imageViews = new Set(images.map((image) => image.bufferView));
  for (const [index, members] of accessorsIn) {
    const view = bufferViews[index];
    if (view === undefined || view.extensions !== undefined || imageViews.has(index)) continue;

    const contiguous = members.every(({ accessor }) => {
      const size = elementBytes(accessor);
      return size !== null && (view.byteStride === undefined || view.byteStride === size);
    });
    if (contiguous) found.add(index);
  }
  return found;
}

/** An accessor's own bytes, or `null` when they are not all there. */
export function bytesOf({ views, bin }: OpenGlb, accessor: GltfAccessor): Buffer | null {
  const view = accessor.bufferView === undefined ? undefined : views[accessor.bufferView];
  const size = elementBytes(accessor);
  if (view === undefined || size === null) return null;

  const { byteOffset: viewStart = 0, byteLength } = view;
  const from = viewStart + (accessor.byteOffset ?? 0);
  const end = from + accessor.count * size;
  return end > viewStart + byteLength || end > bin.length ? null : bin.subarray(from, end);
}
