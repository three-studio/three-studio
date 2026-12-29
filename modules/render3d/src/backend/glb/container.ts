import { aligned, isGltfJson, type GlbContents, type GltfJson } from './document';

/*
 * The GLB container, read and written.
 *
 * A `.glb` is a 12-byte header and a list of chunks: the glTF JSON, then the
 * binary blob its `bufferView`s address.
 */

const MAGIC = 0x46546c67; // 'glTF'
const JSON_CHUNK = 0x4e4f534a; // 'JSON'
const BIN_CHUNK = 0x004e4942; // 'BIN\0'
const HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;

/**
 * Splits a `.glb` into its document and its blob.
 *
 * `null` for anything this cannot put back together byte for byte, and that is
 * the honest answer rather than a partial one: the caller serves the source
 * file instead, which always works.
 */
export function readGlb(bytes: Buffer): GlbContents | null {
  if (bytes.length < HEADER_BYTES) return null;
  if (bytes.readUInt32LE(0) !== MAGIC) return null;
  if (bytes.readUInt32LE(4) !== 2) return null;

  let json: GltfJson | null = null;
  // Annotated: `subarray` answers a view over whatever the buffer is backed by,
  // and an inferred `Buffer.alloc` is narrower than that.
  let bin: Buffer = Buffer.alloc(0);

  let offset = HEADER_BYTES;
  while (offset + CHUNK_HEADER_BYTES <= bytes.length) {
    const length = bytes.readUInt32LE(offset);
    const type = bytes.readUInt32LE(offset + 4);
    const start = offset + CHUNK_HEADER_BYTES;
    if (start + length > bytes.length) return null;

    // Unknown chunk types are skipped rather than refused: the spec reserves
    // them, and a file carrying one is still a file whose images can be scaled.
    if (type === JSON_CHUNK) {
      json = documentOf(bytes.subarray(start, start + length).toString('utf8'));
      if (json === null) return null;
    } else if (type === BIN_CHUNK) {
      bin = bytes.subarray(start, start + length);
    }
    offset = start + length;
  }

  return json === null ? null : { json, bin };
}

/** The document a JSON chunk holds, or `null` for text that is none. */
function documentOf(text: string): GltfJson | null {
  try {
    const read: unknown = JSON.parse(text);
    return isGltfJson(read) ? read : null;
  } catch {
    return null;
  }
}

/** Puts the two back together, with every chunk padded as the format requires. */
export function writeGlb({ json, bin }: GlbContents): Buffer {
  const jsonBytes = Buffer.from(JSON.stringify(json), 'utf8');
  // Spaces for the JSON chunk and zeroes for the binary one, which the spec
  // names specifically: a parser that reads the JSON chunk as text must find
  // whitespace at the end of it and not NUL.
  const jsonPadded = Buffer.alloc(aligned(jsonBytes.length), 0x20);
  jsonBytes.copy(jsonPadded);
  const binPadded = Buffer.alloc(aligned(bin.length), 0x00);
  bin.copy(binPadded);

  const total =
    HEADER_BYTES +
    CHUNK_HEADER_BYTES +
    jsonPadded.length +
    (binPadded.length > 0 ? CHUNK_HEADER_BYTES + binPadded.length : 0);

  const out = Buffer.alloc(total);
  out.writeUInt32LE(MAGIC, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(total, 8);

  let offset = HEADER_BYTES;
  out.writeUInt32LE(jsonPadded.length, offset);
  out.writeUInt32LE(JSON_CHUNK, offset + 4);
  jsonPadded.copy(out, offset + CHUNK_HEADER_BYTES);
  offset += CHUNK_HEADER_BYTES + jsonPadded.length;

  if (binPadded.length > 0) {
    out.writeUInt32LE(binPadded.length, offset);
    out.writeUInt32LE(BIN_CHUNK, offset + 4);
    binPadded.copy(out, offset + CHUNK_HEADER_BYTES);
  }

  return out;
}
