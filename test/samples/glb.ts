/*
 * A GLB file, for the harness and for a test that needs one. Apart from what the
 * app writes its own copies with: a file measured or checked through that code
 * says nothing of it when the same code wrote the file.
 */

/** The file of a glTF document and of the blob its views read. */
export function writeGlb({ json, bin }: { readonly json: object; readonly bin: Buffer }): Buffer {
  // The format names what fills each chunk to four bytes: spaces, which a
  // reader of the document as text passes over, and zeroes after the blob.
  const chunks = [chunk('JSON', Buffer.from(JSON.stringify(json)), ' '), chunk('BIN\0', bin, '\0')];
  const header = Buffer.from('glTF\0\0\0\0\0\0\0\0', 'latin1');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(chunks.flat().reduce((bytes, piece) => bytes + piece.length, header.length), 8);
  return Buffer.concat([header, ...chunks.flat()]);
}

function chunk(type: string, bytes: Buffer, fill: string): readonly Buffer[] {
  const padding = Buffer.alloc(-bytes.length & 3, fill);
  const header = Buffer.from(`\0\0\0\0${type}`, 'latin1');
  header.writeUInt32LE(bytes.length + padding.length, 0);
  return [header, bytes, padding];
}
