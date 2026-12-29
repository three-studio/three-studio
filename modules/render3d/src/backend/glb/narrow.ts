import {
  BYTE,
  FLOAT,
  SHORT,
  UNSIGNED_INT,
  UNSIGNED_SHORT,
  bytesOf,
  type GltfAccessor,
  type GltfMesh,
  type OpenGlb,
} from './document';

/*
 * What a model's geometry can be stored in less of — its indices, its normals,
 * its texture coordinates, its positions —, each beside what it refuses.
 *
 * A refusal is never an error: the numbers stay as wide as they came, and the
 * rest of the file is made smaller without them.
 */

/** The author's answer to each loss, carried down from the sidecar. Indices lose nothing, and are not asked about. */
export interface NarrowOptions {
  /**
   * Whether a normal may be stored in a byte rather than a float.
   *
   * The author's answer, because this one is lossy: a byte describes a
   * direction to under four tenths of a degree, which is invisible on a scanned
   * surface and can band on a large smooth one.
   */
  quantizeNormals: boolean;
  /**
   * Whether a position may be stored in a short rather than a float.
   *
   * Lossy in the other direction: a short describes a place to one part in
   * 65534 *of the mesh it belongs to*, so the error is in millimetres for a
   * room and in centimetres for a landscape. The same author answer as the
   * normals, because it is the same question.
   */
  quantizePositions: boolean;
  /**
   * Whether a texture coordinate that stays inside the unit square may be
   * stored in an unsigned short rather than a float.
   *
   * **Only inside the unit square**, and that restriction is the whole design.
   * A normalised short *is* the coordinate there, so nothing has to be undone
   * and no material has to know anything. Coordinates that tile past one would
   * need a factor, `KHR_texture_transform` is where it would live, and a
   * material is exactly the thing this editor lets an author replace — see the
   * refusal on `insideUnitSquare`.
   */
  quantizeTexCoords: boolean;
}

/** An accessor's numbers, stored smaller. */
export interface Smaller {
  /** The accessor as it will be written, which is what decides how wide it is. */
  readonly accessor: GltfAccessor;
  /**
   * Writes its elements into `out`, `step` bytes apart, and answers the `min`
   * and `max` of what it wrote, which the spec wants in the units it finds.
   * `null` when they are the same numbers, and what the file said still holds.
   */
  write(out: Buffer, step: number): { min: number[]; max: number[] } | null;
}

export interface Narrowed {
  /** What is stored smaller, by the accessor's number. */
  readonly accessors: ReadonlyMap<number, Smaller>;
  /** The box each mesh's positions are now parts of, by the mesh's number: a node has to undo it. */
  readonly boxes: ReadonlyMap<number, Box>;
}

export function narrow(file: OpenGlb, options: NarrowOptions): Narrowed {
  const accessors = new Map<number, Smaller>();
  const boxes = new Map<number, Box>();
  if (options.quantizePositions) {
    for (const { index, positions } of meshesToBox(file)) {
      const box = boxAround(positions);
      if (box === null) continue;
      boxes.set(index, box);
      for (const numbers of positions) accessors.set(numbers.at, quantized(numbers, SHORTS, box));
    }
  }

  // An accessor may serve several primitives; collected first, each is read
  // once, and a second primitive has nothing to add.
  const indices = new Set<number>();
  const normals = new Set<number>();
  const texCoords = new Set<number>();
  for (const { primitives = [] } of file.meshes) {
    for (const { indices: index, attributes = {} } of primitives) {
      if (index !== undefined) indices.add(index);
      for (const [name, at] of Object.entries(attributes)) {
        if (name === 'NORMAL') normals.add(at);
        // Every set, not only the first: a lightmap in `TEXCOORD_1` is the one
        // most likely to sit inside the square, and the rule is the same for
        // all of them because none of them needs anything applied.
        else if (/^TEXCOORD_\d+$/.test(name)) texCoords.add(at);
      }
    }
  }

  const store = (uses: ReadonlySet<number>, smaller: (file: OpenGlb, at: number) => Smaller | null): void => {
    for (const at of uses) {
      const found = smaller(file, at);
      if (found !== null) accessors.set(at, found);
    }
  };
  store(indices, shortIndices);
  if (options.quantizeNormals) store(normals, byteNormals);
  if (options.quantizeTexCoords) store(texCoords, shortTexCoords);
  return { accessors, boxes };
}

/** An accessor's numbers, as the blob holds them. */
interface Numbers {
  readonly at: number;
  readonly accessor: GltfAccessor;
  /** Over its own bytes alone. A `DataView`, since a `Buffer` takes nine times as long to read a float. */
  readonly held: DataView;
}

/** The numbers of the accessor `at`, when they are of this kind, all there, and in a view that can be laid out again. */
function numbersOf(file: OpenGlb, at: number, componentType: number, type: string): Numbers | null {
  const accessor = file.accessors[at];
  if (accessor?.bufferView === undefined || !file.repackable.has(accessor.bufferView)) return null;
  if (accessor.componentType !== componentType || accessor.type !== type) return null;
  const bytes = bytesOf(file, accessor);
  return bytes === null ? null : { at, accessor, held: new DataView(bytes.buffer, bytes.byteOffset, bytes.length) };
}

// --------------------------------------------------------------------- indices

const MAX_UNSIGNED_SHORT = 65535;

/** Indices of four bytes, in two. */
function shortIndices(file: OpenGlb, at: number): Smaller | null {
  const numbers = numbersOf(file, at, UNSIGNED_INT, 'SCALAR');
  if (numbers === null || !fitInShort(numbers)) return null;

  const { accessor, held } = numbers;
  return {
    accessor: { ...accessor, componentType: UNSIGNED_SHORT },
    write(out, step) {
      for (let k = 0; k < accessor.count; k++) {
        out.writeUInt16LE(held.getUint32(k * 4, true), k * step);
      }
      return null;
    },
  };
}

/**
 * Whether every index an accessor holds fits in sixteen bits.
 *
 * Read from the blob rather than taken from the accessor's own `max`, which
 * is optional on indices and is written by the same exporter that chose the
 * wrong width in the first place. A `max` that lies produces triangles
 * pointing at the wrong vertices, and nothing anywhere would say so.
 */
function fitInShort({ held }: Numbers): boolean {
  for (let at = 0; at < held.byteLength; at += 4) {
    if (held.getUint32(at, true) > MAX_UNSIGNED_SHORT) return false;
  }
  return true;
}

// ----------------------------------------------------- floats as parts of one

/**
 * Whole numbers a loader reads back as parts of one: `highest` is one itself,
 * and nothing is written under `lowest`.
 */
interface Parts {
  readonly componentType: number;
  readonly bytes: number;
  readonly lowest: number;
  readonly highest: number;
  write(out: DataView, value: number, at: number): void;
}

/**
 * Clamped at -127 and not -128: the format reads a signed byte back as
 * `max(value / 127, -1)`, so -128 and -127 are the same direction and only one
 * of them round-trips.
 */
const BYTES: Parts = {
  componentType: BYTE,
  bytes: 1,
  lowest: -127,
  highest: 127,
  write: (out, value, at) => out.setInt8(at, value),
};

/** Clamped at -32767 for the same reason: the format reads a signed short back as `max(value / 32767, -1)`. */
const SHORTS: Parts = {
  componentType: SHORT,
  bytes: 2,
  lowest: -32767,
  highest: 32767,
  write: (out, value, at) => out.setInt16(at, value, true),
};

/** Clamped, because `insideUnitSquare` lets a float overshoot by a rounding error rather than refusing it. */
const UNSIGNED_SHORTS: Parts = {
  componentType: UNSIGNED_SHORT,
  bytes: 2,
  lowest: 0,
  highest: MAX_UNSIGNED_SHORT,
  write: (out, value, at) => out.setUint16(at, value, true),
};

/** Where one component's floats lie: around `center`, and `half` as far on each side. */
interface Extent {
  readonly center: number;
  readonly half: number;
}

/** Floats that already are parts of one, and lose nothing but their width. */
const UNIT: Extent = { center: 0, half: 1 };

/** An accessor's floats as `parts` of the extent of each component. */
function quantized({ accessor, held }: Numbers, parts: Parts, extents: readonly Extent[]): Smaller {
  const { componentType, bytes, lowest, highest } = parts;
  return {
    accessor: { ...accessor, componentType, normalized: true },
    write(bytesOut, step) {
      const out = new DataView(bytesOut.buffer, bytesOut.byteOffset, bytesOut.length);
      const min: number[] = [];
      const max: number[] = [];
      for (const [component, { center, half }] of extents.entries()) {
        let least = highest;
        let most = lowest;
        for (let k = 0; k < accessor.count; k++) {
          const unit = (held.getFloat32((k * extents.length + component) * 4, true) - center) / half;
          const value = Math.max(lowest, Math.min(highest, Math.round(unit * highest)));
          parts.write(out, value, k * step + component * bytes);
          least = Math.min(least, value);
          most = Math.max(most, value);
        }
        min.push(least);
        max.push(most);
      }
      return { min, max };
    },
  };
}

// --------------------------------------------------------------------- normals

/**
 * How far a normal's squared length may stray from one before this leaves it
 * alone. Float32 rounding moves it by about 1e-7; this is four orders of
 * magnitude of room, and still catches a normal nobody normalised.
 */
const UNIT_TOLERANCE = 0.01;

/** Normals of twelve bytes, in three. */
function byteNormals(file: OpenGlb, at: number): Smaller | null {
  const numbers = numbersOf(file, at, FLOAT, 'VEC3');
  if (numbers === null || !allUnitLength(numbers)) return null;
  return quantized(numbers, BYTES, [UNIT, UNIT, UNIT]);
}

/**
 * Whether every normal an accessor holds is a unit vector.
 *
 * A signed byte stores a direction, not a length: the format reads it back as
 * `value / 127`, so a normal that arrived 1.4 long comes back at 1.0 and the
 * surface is lit differently. Exporters that write unnormalised normals are
 * rare and they exist, and nothing downstream would report the change — the
 * model would simply look a little wrong.
 */
function allUnitLength({ held }: Numbers): boolean {
  for (let at = 0; at < held.byteLength; at += 12) {
    const x = held.getFloat32(at, true);
    const y = held.getFloat32(at + 4, true);
    const z = held.getFloat32(at + 8, true);
    if (Math.abs(x * x + y * y + z * z - 1) > UNIT_TOLERANCE) return false;
  }
  return true;
}

// --------------------------------------------------------- texture coordinates

/**
 * How far outside the unit square a texture coordinate may sit and still be
 * treated as inside it. A float32 that was meant to be exactly 1 can arrive as
 * 1.0000001; a tenth of a millionth of a UV is a fiftieth of a texel on the
 * largest texture the import allows, so it is clamped rather than refused.
 */
const TEXCOORD_TOLERANCE = 1e-5;

/** Texture coordinates of eight bytes, in four. */
function shortTexCoords(file: OpenGlb, at: number): Smaller | null {
  const numbers = numbersOf(file, at, FLOAT, 'VEC2');
  if (numbers === null || !insideUnitSquare(numbers)) return null;
  return quantized(numbers, UNSIGNED_SHORTS, [UNIT, UNIT]);
}

/**
 * Whether every coordinate an accessor holds stays inside the unit square.
 *
 * The one question that decides whether a texture coordinate can be stored in
 * a short, and it is a question about *values*, not about the material that
 * will sample them. Inside the square a normalised short is the coordinate
 * itself: nothing is applied to it, so nothing has to know.
 *
 * **Outside it, there is no safe answer here.** Coordinates that tile past
 * one would have to be scaled back by a `KHR_texture_transform` on the
 * material — and a model's material is exactly what `ModelComponent`'s
 * `materialId` lets an author replace with one of their own. A replacement
 * carries no transform, would read the coordinates as the unit square they
 * are not, and would tile the texture at the wrong scale with nothing
 * anywhere to say why. Those keep their floats.
 */
function insideUnitSquare({ held }: Numbers): boolean {
  for (let at = 0; at < held.byteLength; at += 4) {
    const value = held.getFloat32(at, true);
    if (!(value >= -TEXCOORD_TOLERANCE && value <= 1 + TEXCOORD_TOLERANCE)) return false;
  }
  return true;
}

// ---------------------------------------------------- positions, and their box

/**
 * The box a whole mesh fits in, an extent an axis: what its positions are
 * stored as parts of, and what a node has to undo to put the mesh back where
 * it was — moved by each `center`, scaled by each `half`.
 */
export type Box = readonly Extent[];

/** A mesh whose positions can be stored as parts of one box. */
interface MeshToBox {
  readonly index: number;
  /** The positions of each of its primitives. */
  readonly positions: readonly Numbers[];
}

/**
 * The meshes whose positions need not stay floats.
 *
 * One box for the mesh and not one per primitive, because the factor that
 * undoes the quantisation rides on a node, and a node carries a mesh whole.
 *
 * The refusals, and what each would produce:
 *
 * - **a skinned mesh**, whose node transform is ignored by the skinning.
 * - **a mesh with morph targets.** A target is a displacement in the mesh's
 *   own space; scaling the base without scaling the targets pulls the shape
 *   apart as soon as the morph is applied.
 * - **a POSITION shared by two meshes**, which would need two boxes at once.
 * - **a mesh no node carries**, which has nowhere to hang a wrapper.
 */
function meshesToBox(file: OpenGlb): MeshToBox[] {
  // A skinned mesh's vertices are placed by its joints, and glTF says the mesh
  // node's own transform is ignored — so a wrapper above it would do nothing and
  // the model would be drawn at the size of the unit cube.
  const skinned = new Set<number>();
  const carried = new Set<number>();
  for (const { mesh, skin } of file.json.nodes ?? []) {
    if (mesh === undefined) continue;
    carried.add(mesh);
    if (skin !== undefined) skinned.add(mesh);
  }

  /** Which meshes each POSITION accessor serves; a shared one has no one box. */
  const sharing = new Map<number, Set<number>>();
  for (const [index, { primitives = [] }] of file.meshes.entries()) {
    for (const { attributes } of primitives) {
      const at = attributes?.['POSITION'];
      if (at === undefined) continue;
      const found = sharing.get(at);
      if (found) found.add(index);
      else sharing.set(at, new Set([index]));
    }
  }

  const positionsOf = ({ primitives = [] }: GltfMesh): Numbers[] | null => {
    const positions: Numbers[] = [];
    for (const { attributes, targets } of primitives) {
      const at = attributes?.['POSITION'];
      if (at === undefined || targets !== undefined || sharing.get(at)?.size !== 1) return null;
      const numbers = numbersOf(file, at, FLOAT, 'VEC3');
      if (numbers === null) return null;
      positions.push(numbers);
    }
    return positions;
  };

  const found: MeshToBox[] = [];
  for (const [index, mesh] of file.meshes.entries()) {
    if (skinned.has(index) || !carried.has(index)) continue;
    const positions = positionsOf(mesh);
    if (positions !== null && positions.length > 0) found.push({ index, positions });
  }
  return found;
}

/**
 * The box these positions fit in, or `null` when one of them is no place.
 *
 * Measured from the bytes rather than read from `accessor.min`, which the
 * spec requires on positions and which an exporter can still get wrong. A box
 * too small clips the model; a box too large spends its precision on nothing.
 */
function boxAround(positions: readonly Numbers[]): Box | null {
  const box: Extent[] = [];
  for (let component = 0; component < 3; component++) {
    let lower = Infinity;
    let upper = -Infinity;
    for (const { held } of positions) {
      for (let at = component * 4; at < held.byteLength; at += 12) {
        const value = held.getFloat32(at, true);
        if (!Number.isFinite(value)) return null;
        lower = Math.min(lower, value);
        upper = Math.max(upper, value);
      }
    }
    // A flat mesh has no extent on one axis. Half of nothing is one, so every
    // value there quantises to zero and the centre puts it back exactly.
    box.push({ center: (upper + lower) / 2, half: (upper - lower) / 2 || 1 });
  }
  return box;
}
