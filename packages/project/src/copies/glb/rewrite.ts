import { BYTE, MESHOPT, SHORT, openGlb, type GlbContents, type GltfNode, type OpenGlb } from './document';
import { narrow, type Box, type NarrowOptions } from './narrow';
import { layOut, type GeometryEncoder } from './views';

/*
 * A `.glb` written again, so what a model carries inside it can be made smaller
 * on the way in.
 *
 * Its geometry and its images are in one binary blob, and three things in that
 * blob are worth rewriting. None can be reached from outside the file:
 *
 * - **its images**. They have no sidecar, no id and no row in the project, so
 *   the only way to cap them is to write the file out again with different
 *   bytes in their views.
 * - **the width of its indices**. An exporter that writes `UNSIGNED_INT`
 *   because that is its default spends four bytes on a triangle corner that two
 *   describe exactly. Measured on the photogrammetry scan this was written for:
 *   22.68 MB of indices whose largest value was 65533.
 * - **the width of its normals**. A unit vector in three floats is twelve bytes
 *   spent on a direction that a byte per axis describes to half a degree. On
 *   the same scan: 22.47 MB that become 7.49.
 *
 * All three end in the same place — a blob rebuilt view by view — so all three
 * happen in one pass. Two passes would mean rebuilding eighty megabytes twice
 * for one file.
 *
 * The source is never touched. The copy goes in the project's cache, which is
 * declared disposable — the same arrangement as the scene index, and for the
 * same reason: a derived file that can be deleted at any time is one nobody has
 * to keep in step.
 *
 * Nothing here imports Electron. Whoever calls it supplies the function that
 * scales an image, which is what lets the container work be tested on its own.
 */

/** What a byte-sized normal needs the file to declare. */
const QUANTIZATION = 'KHR_mesh_quantization';

export interface RewriteOptions extends NarrowOptions {
  /** A smaller copy of one embedded image, or `null` to leave it as it is. */
  scaleImage(bytes: Buffer, mimeType: string): Promise<Buffer | null>;
  /** Compresses one stream of geometry, or `null` to store it as it is. */
  encodeGeometry: GeometryEncoder | null;
}

/**
 * A copy of the file with its embedded images scaled, its indices narrowed to
 * the width they need, and its normals quantised if the author allows it.
 *
 * `null` when nothing changed — or when the file cannot be rebuilt at all — and
 * the caller then serves the source, which is the point of answering rather
 * than throwing.
 */
export async function rewriteGlb(contents: GlbContents, options: RewriteOptions): Promise<GlbContents | null> {
  const file = openGlb(contents);
  if (file === null) return null;

  const images = await scaledImages(file, options);
  const { accessors: smaller, boxes } = narrow(file, options);
  const laid = layOut(file, images, smaller, options.encodeGeometry);
  const isCompressed = laid.fallbackBytes > 0;

  // Everything was laid out again and nothing came out smaller: the copy would
  // be the source with different offsets in it, which is not worth a file.
  if (images.size === 0 && smaller.size === 0 && !isCompressed) return null;

  // A normal in bytes and a position in shorts are the extension's; an unsigned
  // short under an index or a texture coordinate is what plain glTF allows.
  const isQuantized = [...smaller.values()].some(
    ({ accessor: { componentType } }) => componentType === BYTE || componentType === SHORT,
  );
  // `extensionsRequired` and not only `extensionsUsed`, for both of them: a
  // reader that does not know these cannot make sense of a byte where it
  // expects a float, or of a view whose bytes are not where it says. The spec
  // says so in as many words, and three throws rather than guessing.
  const needed = [...(isQuantized ? [QUANTIZATION] : []), ...(isCompressed ? [MESHOPT] : [])];

  const { json } = contents;
  const [blob] = json.buffers ?? [];
  return {
    json: {
      ...json,
      // Only when the document had one: the spec has no empty arrays, and
      // adding a field a file did not carry is a change nobody asked for.
      ...(json.accessors === undefined ? {} : { accessors: laid.accessors }),
      ...(boxes.size === 0 ? {} : { nodes: withWrappers(json.nodes ?? [], boxes) }),
      ...(needed.length === 0
        ? {}
        : {
            extensionsUsed: naming(json.extensionsUsed, needed),
            extensionsRequired: naming(json.extensionsRequired, needed),
          }),
      bufferViews: laid.views,
      buffers: [
        { ...blob, byteLength: laid.byteLength },
        ...(isCompressed
          ? [{ byteLength: laid.fallbackBytes, extensions: { [MESHOPT]: { fallback: true } } }]
          : []),
      ],
    },
    bin: Buffer.concat(laid.parts),
  };
}

/** The images worth scaling, by the view they are in. */
async function scaledImages(
  { json, bin, views, accessorsIn }: OpenGlb,
  { scaleImage }: RewriteOptions,
): Promise<ReadonlyMap<number, Buffer>> {
  const scaled = new Map<number, Buffer>();
  for (const { bufferView: index, mimeType = '' } of json.images ?? []) {
    if (index === undefined || scaled.has(index)) continue;
    // A view an accessor also addresses is left alone entirely, and this is the
    // half that repacking cannot protect: a scaled image is a *different
    // length*, so the accessor's offset inside the view would land in the
    // middle of a JPEG. Nothing declares this overlap illegal and no exporter
    // writes it, which is exactly why it would have gone unnoticed.
    if (accessorsIn.has(index)) continue;

    const view = views[index];
    if (view === undefined) continue;
    const at = view.byteOffset ?? 0;
    // One after the other: a model carries tens of them, and a 4096-square one
    // is 64 MB while it is decoded.
    const bytes = await scaleImage(bin.subarray(at, at + view.byteLength), mimeType);
    if (bytes !== null) scaled.set(index, bytes);
  }
  return scaled;
}

/** What a document names, with `names` too: each once, whether or not it was named already. */
function naming(list: readonly string[] = [], names: readonly string[]): string[] {
  return [...list, ...names.filter((name) => !list.includes(name))];
}

/**
 * The nodes, with a quantised mesh moved on to a wrapper of its own.
 *
 * **A wrapper rather than the node's own transform**, and the difference is
 * an animation. Folding the factor into the node that already carries the
 * mesh works right up until a channel writes that node's scale — and then the
 * factor is gone and the model collapses to the size of a unit cube, with
 * nothing in the file to say why. A child node is below anything that
 * animates the parent, so the factor rides underneath whatever happens above.
 *
 * It is also what lets a mesh be carried by two nodes: both get a wrapper,
 * and the box is the mesh's, so both wrappers say the same thing.
 *
 * Appended, never inserted — the same rule the buffer views follow, and for
 * more reasons here: scenes, children, skin joints and every animation
 * channel name a node by its number.
 */
function withWrappers(nodes: readonly GltfNode[], boxes: ReadonlyMap<number, Box>): GltfNode[] {
  const wrappers: GltfNode[] = [];
  const kept = nodes.map((node) => {
    const { mesh, ...rest } = node;
    const box = mesh === undefined ? undefined : boxes.get(mesh);
    // Both, though a box implies a mesh: the compiler does not follow one
    // into the other, and the wrapper below must be given a mesh, not maybe one.
    if (mesh === undefined || box === undefined) return node;

    const wrapper = nodes.length + wrappers.length;
    wrappers.push({ mesh, translation: box.map(({ center }) => center), scale: box.map(({ half }) => half) });
    return { ...rest, children: [...(node.children ?? []), wrapper] };
  });
  return [...kept, ...wrappers];
}
