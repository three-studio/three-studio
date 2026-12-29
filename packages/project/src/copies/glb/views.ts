import { assertDefined } from '@three-studio/core';
import {
  MESHOPT,
  aligned,
  elementBytes,
  type GltfAccessor,
  type GltfMesh,
  type GltfView,
  type NumberedAccessor,
  type OpenGlb,
} from './document';
import type { Smaller } from './narrow';

/*
 * The blob, laid out again view by view.
 *
 * Every view is copied into a fresh blob in order, so the offsets are recomputed
 * rather than patched. Accessors that overlap in the source stop overlapping,
 * which can make the file slightly larger; that is the correct trade against
 * tracking which bytes are shared by what, and it is nothing beside the images.
 *
 * **Each view is decided on its own**, and a view this cannot account for is
 * copied across untouched rather than making the whole file refuse. There is no
 * middle state: a view is either replaced by a scaled image, repacked from the
 * accessors that address it, or carried over byte for byte.
 *
 * **A repacked view may become several, and the extra ones are appended.** A
 * normal that shrank from twelve bytes to four can no longer share a stride
 * with the position beside it, and glTF allows one stride per view. Appending
 * rather than inserting is what keeps every view index that already existed
 * pointing at what it pointed at — including from places this file does not
 * read, such as a Draco extension naming its own view by number.
 */

/** How a stream of vertices or indices is read back, which the file declares. */
export type EncodeMode = 'ATTRIBUTES' | 'TRIANGLES';

/**
 * Compresses one stream of geometry.
 *
 * Injected the same way the image scaler is, and for the same reason: the
 * encoder is a dependency with a WASM module inside it, and the container
 * work is worth testing without one. `count` elements of `size` bytes go in;
 * whatever comes back is what the file will carry, and the decoder named in
 * `EXT_meshopt_compression` is what turns it back. Byte for byte, except
 * under `TRIANGLES`, where a triangle may come back started at a different
 * corner — the same triangle, wound the same way.
 */
export type GeometryEncoder = (source: Buffer, count: number, size: number, mode: EncodeMode) => Buffer;

/**
 * Where a compressed view says its decompressed bytes live.
 *
 * Nowhere, is the answer. The extension defines a *fallback buffer* — one with
 * a length and no contents — so that a view can go on describing what comes out
 * of the decoder while its real bytes sit compressed in the blob. A source is
 * only ever rebuilt when it has exactly one buffer, so the second index is
 * always free.
 */
const FALLBACK_BUFFER = 1;

/** The views and accessors as they will be written, and the blob they address. */
export interface LaidOut {
  readonly views: GltfView[];
  readonly accessors: GltfAccessor[];
  /** The blob, in parts: `byteLength` bytes once they are put end to end. */
  readonly parts: readonly Buffer[];
  readonly byteLength: number;
  /** How many bytes come out of the decoder, all compressed views together: 0 when none is compressed. */
  readonly fallbackBytes: number;
}

/**
 * Every view of the file, holding `images` in place of the ones scaled and
 * `smaller` in place of the accessors narrowed, compressed by `encode` if
 * there is one and it makes them smaller.
 */
export function layOut(
  file: OpenGlb,
  images: ReadonlyMap<number, Buffer>,
  smaller: ReadonlyMap<number, Smaller>,
  encode: GeometryEncoder | null,
): LaidOut {
  const roles = rolesOf(file.meshes);
  const again = viewsToRepack(file, smaller, encode);

  // The first piece of a view keeps the view's own index; the rest go on the end.
  const views: GltfView[] = [];
  const appended: GltfView[] = [];
  const accessors = [...file.accessors];
  const parts: Buffer[] = [];
  let offset = 0;
  // A compressed view's bytes are not where the view says they are. The view
  // describes what comes *out* of the decoder, in a second buffer that holds
  // nothing — the fallback the extension defines for exactly this — while the
  // extension names the compressed bytes back in the blob. Two address spaces,
  // counted side by side.
  let fallback = 0;

  for (const [index, view] of file.views.entries()) {
    const start = view.byteOffset ?? 0;
    const pieces = again.has(index)
      ? repack(file, start, file.accessorsIn.get(index) ?? [], smaller, roles)
      : [untouched(view, images.get(index) ?? file.bin.subarray(start, start + view.byteLength))];

    for (const [nth, { bytes, byteStride, accessors: inside, stream }] of pieces.entries()) {
      const packed = compressed(bytes, stream, encode);
      const stored = packed?.bytes ?? bytes;

      const padding = aligned(offset) - offset;
      if (padding > 0) parts.push(Buffer.alloc(padding));
      parts.push(stored);
      offset += padding;

      const { byteStride: _replaced, ...rest } = view;
      const base = { ...rest, ...(byteStride === undefined ? {} : { byteStride }), byteLength: bytes.length };
      const bufferView = nth === 0 ? index : file.views.length + appended.length;
      const list = nth === 0 ? views : appended;
      if (packed === null) {
        list.push({ ...base, byteOffset: offset });
      } else {
        fallback = aligned(fallback);
        list.push({
          ...base,
          buffer: FALLBACK_BUFFER,
          byteOffset: fallback,
          extensions: { [MESHOPT]: { buffer: 0, byteOffset: offset, byteLength: stored.length, ...packed.read } },
        });
        fallback += bytes.length;
      }

      for (const { at, accessor } of inside) accessors[at] = { ...accessor, bufferView };
      offset += stored.length;
    }
  }

  return { views: [...views, ...appended], accessors, parts, byteLength: offset, fallbackBytes: fallback };
}

/** The views whose accessors are laid out again, rather than carried over as they stand. */
function viewsToRepack(
  file: OpenGlb,
  smaller: ReadonlyMap<number, Smaller>,
  encode: GeometryEncoder | null,
): ReadonlySet<number> {
  // With an encoder, every view of accessors is laid out again even when none
  // of its own bytes changed. Compression needs each view to be one stream of
  // one width, and that is exactly what laying it out again produces — so
  // texture coordinates that keep their floats are made smaller all the same:
  // the 14.98 MB of a scan came down to 9.54.
  if (encode !== null) return file.repackable;

  const found = new Set<number>();
  for (const { accessor } of smaller.values()) {
    if (accessor.bufferView !== undefined) found.add(accessor.bufferView);
  }
  return found;
}

// ------------------------------------------------------------ a view, repacked

/**
 * What an accessor is *for*, which decides how its bytes may be laid out.
 *
 * glTF asks opposite things of the two: a view of vertex attributes shared by
 * several accessors **must** declare a `byteStride`, and a view of indices —
 * or of anything that is neither — **must not**.
 */
type Role = 'attribute' | 'index' | 'other';

/** What each accessor a mesh names is for; one no mesh names is for something else. */
function rolesOf(meshes: readonly GltfMesh[]): ReadonlyMap<number, Role> {
  const roles = new Map<number, Role>();
  for (const { primitives = [] } of meshes) {
    for (const { indices, attributes = {}, targets = [] } of primitives) {
      if (indices !== undefined) roles.set(indices, 'index');
      for (const named of [attributes, ...targets]) {
        for (const at of Object.values(named)) roles.set(at, 'attribute');
      }
    }
  }
  return roles;
}

/** A stretch of the blob, and the view that will describe it. */
interface Piece {
  readonly bytes: Buffer;
  readonly byteStride?: number | undefined;
  /** The accessors inside it as they will be written, but for the number of the view. */
  readonly accessors: readonly NumberedAccessor[];
  /** How the encoder would read this piece, when it is one clean stream. */
  readonly stream: Stream | null;
}

/** Elements of `size` bytes, end to end. */
interface Stream {
  readonly size: number;
  readonly mode: EncodeMode;
}

/** A view carried over as it stands, or the scaled image that takes its place. */
function untouched({ byteStride }: GltfView, bytes: Buffer): Piece {
  return { bytes, byteStride, accessors: [], stream: null };
}

/** An accessor of a view being repacked. */
interface Member extends NumberedAccessor {
  /** What it is stored as, when that is smaller. */
  readonly smaller: Smaller | undefined;
  /** How wide one of its elements will be. */
  readonly size: number;
}

/** The accessors that share a view once it is repacked. */
interface Group {
  readonly role: Role;
  readonly byteStride: number | undefined;
  /** The width of its first accessor's elements, stride included: its stream's, if the others follow. */
  readonly width: number;
  readonly members: Member[];
}

/** What a view that starts at `start` becomes: one piece per role and element width. */
function repack(
  file: OpenGlb,
  start: number,
  accessors: readonly NumberedAccessor[],
  smaller: ReadonlyMap<number, Smaller>,
  roles: ReadonlyMap<number, Role>,
): Piece[] {
  const inOrder = [...accessors].sort(
    (left, right) => (left.accessor.byteOffset ?? 0) - (right.accessor.byteOffset ?? 0) || left.at - right.at,
  );

  const groups = new Map<string, Group>();
  for (const { at, accessor } of inOrder) {
    const role = roles.get(at) ?? 'other';
    const stored = smaller.get(at);
    const size = assertDefined(elementBytes(stored?.accessor ?? accessor), 'the size of an accessor laid out again');
    const member = { at, accessor, smaller: stored, size };

    // **Only vertex attributes split.** A view of attributes declares one
    // stride for all of them, so a normal that shrank from twelve bytes to
    // four can no longer share the view its position sits in. Indices and
    // everything else are tightly packed and carry no stride at all, and
    // component types of different widths sit side by side there quite
    // happily — splitting those would be views bought for nothing.
    const key = role === 'attribute' ? `attribute:${size}` : role;
    const found = groups.get(key);
    if (found) {
      found.members.push(member);
      continue;
    }
    // A stride has to be a multiple of four — WebGPU rejects anything else —
    // so three bytes of normal ride in four.
    const byteStride = role === 'attribute' ? aligned(size) : undefined;
    groups.set(key, { role, byteStride, width: byteStride ?? size, members: [member] });
  }
  return [...groups.values()].map((group) => pieceOf(file.bin, start, group));
}

/** The accessors of a group, end to end. */
function pieceOf(bin: Buffer, start: number, { role, byteStride, width, members }: Group): Piece {
  const parts: Buffer[] = [];
  const accessors: NumberedAccessor[] = [];
  let offset = 0;
  let uniform = true;
  for (const member of members) {
    const step = byteStride ?? member.size;
    // To the element and not to four, so a run of one width leaves no gap at
    // all: a stream the encoder can take is one where `count * size` is the
    // whole length, and a padding byte in the middle would end that. Where
    // the width does change, the gap is what keeps the next accessor's
    // offset a multiple of its own component size.
    const padding = (step - (offset % step)) % step;
    if (padding > 0) parts.push(Buffer.alloc(padding));
    if (padding > 0 || step !== width) uniform = false;
    offset += padding;

    const { bytes, accessor } = written(bin, start, member, step);
    parts.push(bytes);
    accessors.push({ at: member.at, accessor: { ...accessor, byteOffset: offset } });
    offset += bytes.length;
  }
  const mode = role === 'index' ? 'TRIANGLES' : 'ATTRIBUTES';
  return { bytes: Buffer.concat(parts), byteStride, accessors, stream: uniform ? { size: width, mode } : null };
}

/** One accessor's elements, `step` bytes apart, and what the document will say of them. */
function written(
  bin: Buffer,
  start: number,
  { accessor, smaller, size }: Member,
  step: number,
): { bytes: Buffer; accessor: GltfAccessor } {
  const { count } = accessor;
  if (smaller !== undefined) {
    const bytes = Buffer.alloc(count * step);
    const bounds = smaller.write(bytes, step);
    // Only where the file had them. Adding bounds an accessor never carried
    // would be answering a question nobody asked.
    const restated = bounds !== null && accessor.min !== undefined ? bounds : {};
    return { bytes, accessor: { ...smaller.accessor, ...restated } };
  }

  // Unchanged, and usually unmoved as well: one copy rather than one per
  // element, which is two million of them on a scan of this size.
  const from = start + (accessor.byteOffset ?? 0);
  if (step === size) return { bytes: bin.subarray(from, from + size * count), accessor };
  const bytes = Buffer.alloc(count * step);
  for (let k = 0; k < count; k++) bin.copy(bytes, k * step, from + k * size, from + (k + 1) * size);
  return { bytes, accessor };
}

// ---------------------------------------------------------------- compression

/**
 * What the encoder will not take, and what would be wrong to hand it.
 *
 * A stream of attributes is addressed four bytes at a time and the codec holds
 * a window per byte lane, so the stride has to divide into four and stay small.
 * A stream of triangles is three indices at a time, of two bytes or four — a
 * count that is not a multiple of three is a line or a point list, which this
 * leaves alone rather than encoding as something it is not.
 */
const MAX_ATTRIBUTE_STRIDE = 256;

/**
 * The compressed form of a piece and how it is read back, or `null` to store
 * it as it stands.
 *
 * The refusals are the encoder's own contract, and each of them is a stream
 * this would be describing wrongly rather than one it could not squeeze: a
 * width that four does not divide, or that a byte lane cannot address; a
 * triangle list whose count is not a multiple of three, which is a line or a
 * point list wearing the wrong name; and a piece with a gap in it, where
 * `count * size` is no longer the whole length.
 *
 * And an encoding that came out no smaller than what it encodes is dropped:
 * a view is never made bigger by being compressed.
 */
function compressed(
  bytes: Buffer,
  stream: Stream | null,
  encode: GeometryEncoder | null,
): { bytes: Buffer; read: { count: number; byteStride: number; mode: EncodeMode } } | null {
  if (encode === null || stream === null) return null;

  const { size, mode } = stream;
  if (bytes.length === 0 || bytes.length % size !== 0) return null;
  const count = bytes.length / size;

  if (mode === 'TRIANGLES') {
    if ((size !== 2 && size !== 4) || count % 3 !== 0) return null;
  } else if (size % 4 !== 0 || size > MAX_ATTRIBUTE_STRIDE) return null;

  const encoded = encode(bytes, count, size, mode);
  return encoded.length < bytes.length ? { bytes: encoded, read: { count, byteStride: size, mode } } : null;
}
